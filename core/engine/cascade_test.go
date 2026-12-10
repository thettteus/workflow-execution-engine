package engine_test

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/model"
)

// tierProvider records which model each call asked for and plays back one
// scripted result per call (the last one repeats).
type tierProvider struct {
	mu      sync.Mutex
	results []any // string (output) or error
	models  []string
}

func (p *tierProvider) Complete(_ context.Context, _ []model.Message, params model.Params) (model.Response, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	r := p.results[min(len(p.models), len(p.results)-1)]
	p.models = append(p.models, params.Model)
	if err, ok := r.(error); ok {
		return model.Response{}, err
	}
	return model.Response{Content: r.(string), InputTokens: 10, OutputTokens: 5}, nil
}

const (
	badOutput  = `{"nope":1}`
	goodOutput = `{"score":0.5,"issues":[]}`
)

func runCascade(t *testing.T, p *tierProvider, maxRetries int, cascade ...string) (error, []domain.Event) {
	t.Helper()
	w := scoreWorker(maxRetries)
	for _, m := range cascade {
		w.Model.Cascade = append(w.Model.Cascade, domain.ModelConfig{Model: m})
	}
	workers := engine.MapWorkerSource{"reviewer@1.0.0": w}
	s, log := newScheduler(t, engine.NewWorkerExecutor(workers, fakeRegistry(p)))
	wf := &domain.Workflow{ID: "cas", Version: "1.0.0", Nodes: []domain.Node{{ID: "A", Worker: "reviewer@1.0.0"}}}
	_, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Concurrency: 1, Budget: domain.Budget{MaxRetriesPerNode: 2}, RetryBackoff: -1})
	events, _ := log.ReadAll("e1")
	return err, events
}

func countType(events []domain.Event, typ domain.EventType) int {
	n := 0
	for _, ev := range events {
		if ev.Type == typ {
			n++
		}
	}
	return n
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// TestCascadeEscalatesOnContractViolation is REQ-ROUTE-02/03: the cheap tier's
// output fails the contract, the retry runs on the next tier, and the log says
// which models were involved and what the rejected attempt cost.
func TestCascadeEscalatesOnContractViolation(t *testing.T) {
	p := &tierProvider{results: []any{badOutput, goodOutput}}
	err, events := runCascade(t, p, 1, "gpt-4.1")
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := []string{"gpt-4o-mini", "gpt-4.1"}; !equalStrings(p.models, want) {
		t.Errorf("models called = %v, want %v", p.models, want)
	}
	if countType(events, domain.Retry) != 1 || countType(events, domain.ModelEscalated) != 1 {
		t.Errorf("want one Retry and one ModelEscalated")
	}
	esc := lastPayload(t, events, domain.ModelEscalated)
	from, _ := esc["from"].(map[string]any)
	to, _ := esc["to"].(map[string]any)
	if from["model"] != "gpt-4o-mini" || to["model"] != "gpt-4.1" || from["provider"] != "openai" {
		t.Errorf("ModelEscalated from/to = %v → %v", from, to)
	}
	cost, _ := esc["attemptCostUsd"].(float64)
	if cost <= 0 || esc["attemptTokens"] != float64(15) || esc["reason"] != "contract_violation" {
		t.Errorf("ModelEscalated must carry the rejected attempt's spend and reason: %v", esc)
	}
	if got := lastPayload(t, events, domain.WorkerFinished)["model"]; got != "gpt-4.1" {
		t.Errorf("WorkerFinished model = %v, want the tier that answered", got)
	}
}

// TestTransientErrorStaysOnTier: a rate limit says nothing about the model, so
// the retry uses the same tier; only the later contract violation escalates.
func TestTransientErrorStaysOnTier(t *testing.T) {
	p := &tierProvider{results: []any{&model.TransientError{Err: errors.New("429")}, badOutput, goodOutput}}
	err, events := runCascade(t, p, 1, "gpt-4.1")
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := []string{"gpt-4o-mini", "gpt-4o-mini", "gpt-4.1"}; !equalStrings(p.models, want) {
		t.Errorf("models called = %v, want %v", p.models, want)
	}
	if n := countType(events, domain.ModelEscalated); n != 1 {
		t.Errorf("ModelEscalated = %d, want 1 (the transient retry is not an escalation)", n)
	}
}

// TestCascadeStaysOnLastTier: once the tiers run out, further contract retries
// stay on the last one, and the Failure names it.
func TestCascadeStaysOnLastTier(t *testing.T) {
	p := &tierProvider{results: []any{badOutput}}
	err, events := runCascade(t, p, 2, "gpt-4.1")
	if err == nil {
		t.Fatal("a terminal contract violation must fail the run")
	}
	if want := []string{"gpt-4o-mini", "gpt-4.1", "gpt-4.1"}; !equalStrings(p.models, want) {
		t.Errorf("models called = %v, want %v", p.models, want)
	}
	if n := countType(events, domain.ModelEscalated); n != 1 {
		t.Errorf("ModelEscalated = %d, want 1", n)
	}
	if got := lastPayload(t, events, domain.Failure)["model"]; got != "gpt-4.1" {
		t.Errorf("Failure model = %v, want gpt-4.1", got)
	}
}

// TestNoCascadeNamesTheModel: a Worker without a cascade is unchanged, and its
// WorkerFinished now names the model too.
func TestNoCascadeNamesTheModel(t *testing.T) {
	p := &tierProvider{results: []any{goodOutput}}
	err, events := runCascade(t, p, 1)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if countType(events, domain.ModelEscalated) != 0 {
		t.Error("no cascade, no escalation")
	}
	if got := lastPayload(t, events, domain.WorkerFinished)["model"]; got != "gpt-4o-mini" {
		t.Errorf("WorkerFinished model = %v", got)
	}
}
