package engine_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/model"
)

// slowProvider answers after delay, or, if ctx ends first, fails the way the
// real HTTP providers do: as a transient error (REQ-MODEL-05). first, when set,
// is returned once before any slow call.
type slowProvider struct {
	mu    sync.Mutex
	delay time.Duration
	out   string
	first error
	calls int
}

func (p *slowProvider) Complete(ctx context.Context, _ []model.Message, _ model.Params) (model.Response, error) {
	p.mu.Lock()
	p.calls++
	first := p.first
	p.first = nil
	p.mu.Unlock()
	if first != nil {
		return model.Response{}, first
	}
	select {
	case <-time.After(p.delay):
		return model.Response{Content: p.out, InputTokens: 10, OutputTokens: 5}, nil
	case <-ctx.Done():
		return model.Response{}, &model.TransientError{Err: ctx.Err()}
	}
}

func (p *slowProvider) callCount() int { p.mu.Lock(); defer p.mu.Unlock(); return p.calls }

func runOneWorker(t *testing.T, p model.Provider, maxContractRetries int, budget domain.Budget, cascade ...string) (*engine.Result, error, []domain.Event) {
	t.Helper()
	worker := scoreWorker(maxContractRetries)
	for _, modelID := range cascade {
		worker.Model.Cascade = append(worker.Model.Cascade, domain.ModelConfig{Model: modelID})
	}
	workers := engine.MapWorkerSource{"reviewer@1.0.0": worker}
	s, log := newScheduler(t, engine.NewWorkerExecutor(workers, fakeRegistry(p)))
	wf := &domain.Workflow{ID: "dur", Version: "1.0.0", Nodes: []domain.Node{{ID: "A", Worker: "reviewer@1.0.0"}}}
	res, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Concurrency: 1, Budget: budget, RetryBackoff: -1})
	events, _ := log.ReadAll("e1")
	return res, err, events
}

// TestDurationAllowanceSpansContractRetries is REQ-BUDGET-04: every attempt
// finishes well inside any per-call timeout, but together they pass
// maxDurationMs. The run must halt on the one execution allowance instead of
// giving each retry a fresh one.
func TestDurationAllowanceSpansContractRetries(t *testing.T) {
	p := &slowProvider{delay: 40 * time.Millisecond, out: `{"nope":1}`} // always violates the contract
	res, err, events := runOneWorker(t, p, 10, domain.Budget{MaxDurationMs: 100}, "gpt-4.1", "gpt-4.1-mini")

	if !errors.Is(err, engine.ErrBudgetExceeded) || !res.BudgetExceeded {
		t.Fatalf("err = %v (budgetExceeded=%v), want ErrBudgetExceeded", err, res.BudgetExceeded)
	}
	if got := lastPayload(t, events, domain.BudgetExceeded)["dimension"]; got != "duration" {
		t.Errorf("BudgetExceeded dimension = %v, want duration", got)
	}
	if countType(events, domain.ModelEscalated) == 0 {
		t.Error("want a tier escalation before the execution duration is exhausted")
	}
	if n := p.callCount(); n > 3 {
		t.Errorf("provider called %d times; a 100ms allowance fits at most 3 starts of 40ms attempts", n)
	}
	prev := float64(100)
	for _, ev := range events {
		if ev.Type != domain.Retry {
			continue
		}
		rem, ok := ev.Payload["remainingDurationMs"].(float64)
		if !ok || rem < 0 || rem > prev {
			t.Errorf("Retry remainingDurationMs = %v, want a non-negative value that only decreases", ev.Payload["remainingDurationMs"])
		}
		prev = rem
	}
	if res.SpentTokens == 0 {
		t.Error("rejected attempts were billed and must still count")
	}
}

// TestDeadlineMidCallIsNotAProviderTimeout: the allowance runs out while a call
// is in flight. The provider reports a transient error, as a real HTTP client
// does, but the engine must report the execution's deadline and not retry.
func TestDeadlineMidCallIsNotAProviderTimeout(t *testing.T) {
	p := &slowProvider{delay: time.Hour}
	res, err, events := runOneWorker(t, p, 1, domain.Budget{MaxDurationMs: 50, MaxRetriesPerNode: 3})

	if !errors.Is(err, engine.ErrBudgetExceeded) || !res.BudgetExceeded {
		t.Fatalf("err = %v, want ErrBudgetExceeded", err)
	}
	if n := p.callCount(); n != 1 {
		t.Errorf("provider called %d times, want 1: a spent allowance is never retried", n)
	}
	for _, ev := range events {
		if ev.Type == domain.Retry {
			t.Fatalf("unexpected Retry after the deadline: %v", ev.Payload)
		}
	}
	if got := lastPayload(t, events, domain.BudgetExceeded)["dimension"]; got != "duration" {
		t.Errorf("BudgetExceeded dimension = %v, want duration", got)
	}
}

// TestProviderTimeoutWithAllowanceLeftStaysTransient: a provider's own timeout,
// with time still left, is a transient failure retried on the same node.
func TestProviderTimeoutWithAllowanceLeftStaysTransient(t *testing.T) {
	p := &slowProvider{
		out:   `{"score":0.5,"issues":[]}`,
		first: &model.TransientError{Err: context.DeadlineExceeded}, // the HTTP client's timeout
	}
	_, err, events := runOneWorker(t, p, 1, domain.Budget{MaxDurationMs: 10_000, MaxRetriesPerNode: 2})

	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	rem, ok := lastPayload(t, events, domain.Retry)["remainingDurationMs"].(float64)
	if !ok || rem <= 0 || rem > 10_000 {
		t.Errorf("Retry remainingDurationMs = %v, want within (0, 10000]", rem)
	}
}
