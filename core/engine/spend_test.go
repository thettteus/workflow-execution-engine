package engine_test

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
)

// afterB makes A finish only once B has started: a limit that A crosses before
// that rightly keeps B from starting. Each then takes its own time.
func afterB(a, b time.Duration) func(id string) {
	started := make(chan struct{})
	start := sync.OnceFunc(func() { close(started) })
	return func(id string) {
		if id == "B" {
			start()
			time.Sleep(b)
			return
		}
		<-started
		time.Sleep(a)
	}
}

// lastPayload returns the payload of the last event of typ in events.
func lastPayload(t *testing.T, events []domain.Event, typ domain.EventType) map[string]any {
	t.Helper()
	var p map[string]any
	for _, ev := range events {
		if ev.Type == typ {
			p = ev.Payload
		}
	}
	if p == nil {
		t.Fatalf("no %s event recorded", typ)
	}
	return p
}

// TestRejectedAttemptSpendIsCounted is REQ-BUDGET-03 across a contract retry: a
// model call whose output the contract rejected was still billed, so its tokens
// count toward the node's total and the execution's spend — not just the final
// successful attempt's.
func TestRejectedAttemptSpendIsCounted(t *testing.T) {
	workers := engine.MapWorkerSource{"reviewer@1.0.0": scoreWorker(1)}
	p := &fakeProvider{outputs: []string{`{"score":"bad"}`, `{"score":0.5,"issues":[]}`}} // 15 tokens per call
	s, log := newScheduler(t, engine.NewWorkerExecutor(workers, fakeRegistry(p)))

	wf := &domain.Workflow{ID: "sp", Version: "1.0.0", Nodes: []domain.Node{{ID: "A", Worker: "reviewer@1.0.0"}}}
	res, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Concurrency: 1})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if res.SpentTokens != 30 || res.Nodes["A"].Tokens != 30 {
		t.Errorf("spent tokens = %d (node %d), want 30 for two billed calls", res.SpentTokens, res.Nodes["A"].Tokens)
	}
	events, _ := log.ReadAll("e1")
	if got := lastPayload(t, events, domain.WorkerFinished)["tokens"]; got != float64(30) {
		t.Errorf("WorkerFinished tokens = %v, want 30", got)
	}
	if got := lastPayload(t, events, domain.Retry)["attemptTokens"]; got != float64(15) {
		t.Errorf("Retry attemptTokens = %v, want 15", got)
	}
}

// TestFailedNodeSpendIsCounted: a node that exhausts its contract retries still
// spent every attempt; the Failure event and the run's totals record it.
func TestFailedNodeSpendIsCounted(t *testing.T) {
	workers := engine.MapWorkerSource{"reviewer@1.0.0": scoreWorker(1)}
	p := &fakeProvider{outputs: []string{`{"nope":1}`}} // always malformed
	s, log := newScheduler(t, engine.NewWorkerExecutor(workers, fakeRegistry(p)))

	wf := &domain.Workflow{ID: "sp", Version: "1.0.0", Nodes: []domain.Node{{ID: "A", Worker: "reviewer@1.0.0"}}}
	res, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Concurrency: 1})
	if err == nil {
		t.Fatal("a terminal contract violation must fail the run")
	}
	if res.SpentTokens != 30 || res.Nodes["A"].Tokens != 30 {
		t.Errorf("spent tokens = %d (node %d), want 30 for two rejected calls", res.SpentTokens, res.Nodes["A"].Tokens)
	}
	events, _ := log.ReadAll("e1")
	if got := lastPayload(t, events, domain.Failure)["tokens"]; got != float64(30) {
		t.Errorf("Failure tokens = %v, want 30", got)
	}
}

// TestFailedSpendCanExhaustBudget: rejected attempts count toward the budget, so
// a node that keeps producing invalid output halts the run with BudgetExceeded
// even though it never succeeded: B, which waits for its turn, does not start.
func TestFailedSpendCanExhaustBudget(t *testing.T) {
	workers := engine.MapWorkerSource{"reviewer@1.0.0": scoreWorker(1)}
	p := &fakeProvider{outputs: []string{`{"nope":1}`}}
	s, log := newScheduler(t, engine.NewWorkerExecutor(workers, fakeRegistry(p)))

	wf := &domain.Workflow{ID: "sp", Version: "1.0.0", Nodes: []domain.Node{
		{ID: "A", Worker: "reviewer@1.0.0", OnFailure: &domain.FailurePolicy{Mode: domain.FailContinue}},
		{ID: "B", Worker: "reviewer@1.0.0"},
	}}
	res, err := s.Run(context.Background(), wf, engine.RunOptions{
		ExecutionID: "e1", Concurrency: 1,
		Budget: domain.Budget{MaxTokens: 20},
	})
	if !errors.Is(err, engine.ErrBudgetExceeded) || !res.BudgetExceeded {
		t.Fatalf("err = %v, BudgetExceeded = %v; want the rejected spend to exhaust the budget", err, res.BudgetExceeded)
	}
	if n := eventCount(t, log, "e1", domain.BudgetExceeded); n != 1 {
		t.Errorf("BudgetExceeded events = %d, want 1", n)
	}
}

// TestResumeContinuesRecordedBudget: a resumed run (every approval is one) is the
// same execution, so spend its earlier segments recorded still counts. A run
// that already exhausted its budget must not dispatch anything on resume.
func TestResumeContinuesRecordedBudget(t *testing.T) {
	stub := newStub()
	stub.cost["A"] = 0.01
	stub.cost["B"] = 0.01
	s, log := newScheduler(t, stub)

	wf := &domain.Workflow{
		ID: "line", Version: "1.0.0",
		Nodes: []domain.Node{node("A"), node("B")},
		Edges: []domain.Edge{{From: "A", To: "B"}},
	}
	opts := engine.RunOptions{ExecutionID: "e1", Concurrency: 1, Budget: domain.Budget{MaxCostUSD: 0.01}}
	if _, err := s.Run(context.Background(), wf, opts); !errors.Is(err, engine.ErrBudgetExceeded) {
		t.Fatalf("first run err = %v, want ErrBudgetExceeded", err)
	}

	res, err := s.Resume(context.Background(), "e1")
	if !errors.Is(err, engine.ErrBudgetExceeded) {
		t.Fatalf("resume err = %v, want ErrBudgetExceeded (the recorded spend already crosses the limit)", err)
	}
	if stub.startCount("B") != 0 {
		t.Error("resume dispatched B although the execution's budget was already exhausted")
	}
	if res.SpentCostUSD != 0.01 {
		t.Errorf("resumed SpentCostUSD = %v, want the execution's recorded 0.01", res.SpentCostUSD)
	}
	if n := eventCount(t, log, "e1", domain.BudgetExceeded); n != 2 {
		t.Errorf("BudgetExceeded events = %d, want one per halted segment (2)", n)
	}
}

// TestALimitKeepsWhatWasPaidFor: a crossed limit starts nothing new, and cuts
// neither a step that is running nor a run whose steps are all done (ADR 0031).
func TestALimitKeepsWhatWasPaidFor(t *testing.T) {
	stub := newStub()
	stub.cost["A"], stub.cost["B"] = 0.02, 0.02
	stub.delay = 40 * time.Millisecond
	stub.onStart = afterB(0, 40*time.Millisecond) // B is still running when A crosses the limit
	s, log := newScheduler(t, stub)
	limit := domain.Budget{MaxCostUSD: 0.01}

	both := &domain.Workflow{ID: "both", Version: "1.0.0", Nodes: []domain.Node{node("A"), node("B")}}
	res, err := s.Run(context.Background(), both, engine.RunOptions{ExecutionID: "e1", Concurrency: 2, Budget: limit})
	if err != nil || res.State != domain.ExecutionSucceeded || res.SpentCostUSD != 0.04 {
		t.Fatalf("res = %+v, err = %v; want both steps kept", res, err)
	}
	if n := eventCount(t, log, "e1", domain.BudgetExceeded); n != 0 {
		t.Errorf("BudgetExceeded events = %d, want none: nothing was left to start", n)
	}
	events, _ := log.ReadAll("e1")
	if got := lastPayload(t, events, domain.BudgetWarning)["dimension"]; got != "cost" {
		t.Errorf("the warning names %v, want the limit the run passed", got)
	}

	more := &domain.Workflow{ID: "more", Version: "1.0.0", Nodes: []domain.Node{node("A"), node("B"), node("C")}, Edges: []domain.Edge{{From: "A", To: "C"}}}
	res, err = s.Run(context.Background(), more, engine.RunOptions{ExecutionID: "e2", Concurrency: 2, Budget: limit})
	if !errors.Is(err, engine.ErrBudgetExceeded) || res.Nodes["B"].State != engine.StateSucceeded || stub.startCount("C") != 0 {
		t.Errorf("res = %+v, err = %v; want B finished and C never started", res, err)
	}
	if n := eventCount(t, log, "e2", domain.BudgetExceeded); n != 1 {
		t.Errorf("BudgetExceeded events = %d, want 1", n)
	}
}

// TestALimitStopsFurtherAttempts: the attempt at work when a limit is crossed
// finishes, and no other one starts: neither the step's own, nor one of a step
// beside it (REQ-BUDGET-01).
func TestALimitStopsFurtherAttempts(t *testing.T) {
	p := &fakeProvider{outputs: []string{`{"nope":1}`}} // 15 tokens per call, always rejected
	s, log := newScheduler(t, engine.NewWorkerExecutor(engine.MapWorkerSource{"reviewer@1.0.0": scoreWorker(4)}, fakeRegistry(p)))
	alone := &domain.Workflow{ID: "alone", Version: "1.0.0", Nodes: []domain.Node{{ID: "A", Worker: "reviewer@1.0.0"}}}
	res, err := s.Run(context.Background(), alone, engine.RunOptions{ExecutionID: "e1", Budget: domain.Budget{MaxTokens: 20}})
	if !errors.Is(err, engine.ErrBudgetExceeded) || p.callCount() != 2 || res.SpentTokens != 30 {
		t.Errorf("err = %v, calls = %d, tokens = %d; want the limit to stop A after 2 calls", err, p.callCount(), res.SpentTokens)
	}
	events, _ := log.ReadAll("e1")
	if n := countType(events, domain.BudgetExceeded); n != 1 {
		t.Errorf("BudgetExceeded events = %d, want 1", n)
	}
	if failure := lastPayload(t, events, domain.Failure); failure["tokens"] != float64(30) || failure["model"] != "gpt-4o-mini" {
		t.Errorf("failure = %v, want the spend and the model of the attempts", failure)
	}
	// The step says why it failed, and the run says that it stopped at its limit.
	if said := lastPayload(t, events, domain.Failure)["error"].(string); !strings.Contains(said, "schema") || strings.Contains(said, "budget") {
		t.Errorf("the failure says %q, want what was wrong with the answer", said)
	}
	if n := countType(events, domain.ContractViolation); n != 1 {
		t.Errorf("ContractViolation events = %d, want 1", n)
	}

	stub := newStub()
	stub.cost["A"], stub.fails["B"] = 0.02, 5
	stub.onStart = afterB(0, 40*time.Millisecond) // B is still running when A crosses the limit
	s, log = newScheduler(t, stub)
	beside := &domain.Workflow{ID: "beside", Version: "1.0.0", Nodes: []domain.Node{node("A"), node("B")}}
	// Nor does the run wait for an attempt that the limit does not allow.
	_, err = s.Run(context.Background(), beside, engine.RunOptions{ExecutionID: "e2", Concurrency: 2, RetryBackoff: time.Hour, Budget: domain.Budget{MaxCostUSD: 0.01, MaxRetriesPerNode: 5}})
	if !errors.Is(err, engine.ErrBudgetExceeded) || stub.startCount("B") != 1 {
		t.Errorf("err = %v, B started %d times; want 1", err, stub.startCount("B"))
	}
	if n := eventCount(t, log, "e2", domain.BudgetExceeded); n != 1 {
		t.Errorf("BudgetExceeded events = %d, want 1", n)
	}
}

// TestALimitCrossedDuringAWaitStopsTheNextAttempt: B failed first and waits to
// try again when A crosses the limit.
func TestALimitCrossedDuringAWaitStopsTheNextAttempt(t *testing.T) {
	stub := newStub()
	stub.cost["A"], stub.fails["B"] = 0.02, 5
	stub.onStart = afterB(20*time.Millisecond, 0)
	s, _ := newScheduler(t, stub)
	wf := &domain.Workflow{ID: "beside", Version: "1.0.0", Nodes: []domain.Node{node("A"), node("B")}}
	_, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Concurrency: 2, RetryBackoff: 200 * time.Millisecond, Budget: domain.Budget{MaxCostUSD: 0.01, MaxRetriesPerNode: 5}})
	if !errors.Is(err, engine.ErrBudgetExceeded) || stub.startCount("B") != 1 {
		t.Errorf("err = %v, B started %d times; want 1", err, stub.startCount("B"))
	}
}

// TestAFailedRunSaysThatItPassedItsLimit: the limit stopped nothing, and the
// step beside failed for its own reason (REQ-BUDGET-02).
func TestAFailedRunSaysThatItPassedItsLimit(t *testing.T) {
	stub := newStub()
	stub.cost["A"], stub.fatal["B"] = 0.02, true
	stub.onStart = afterB(0, 40*time.Millisecond)
	s, log := newScheduler(t, stub)
	wf := &domain.Workflow{ID: "beside", Version: "1.0.0", Nodes: []domain.Node{node("A"), node("B")}}
	res, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Concurrency: 2, Budget: domain.Budget{MaxCostUSD: 0.01}})
	if err == nil || errors.Is(err, engine.ErrBudgetExceeded) || res.State != domain.ExecutionFailed {
		t.Fatalf("res = %+v, err = %v; want B's own failure", res, err)
	}
	events, _ := log.ReadAll("e1")
	if got := lastPayload(t, events, domain.BudgetWarning)["dimension"]; got != "cost" {
		t.Errorf("the warning names %v, want the limit the run passed", got)
	}
}

// TestARaisedLimitGoesOn: a person raises the limit and the same run finishes
// from where it stopped (REQ-BUDGET-06).
func TestARaisedLimitGoesOn(t *testing.T) {
	stub := newStub()
	stub.cost["A"], stub.cost["B"] = 0.01, 0.01
	s, _ := newScheduler(t, stub)
	wf := &domain.Workflow{ID: "line", Version: "1.0.0", Nodes: []domain.Node{node("A"), node("B")}, Edges: []domain.Edge{{From: "A", To: "B"}}}
	if _, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Budget: domain.Budget{MaxCostUSD: 0.01}}); !errors.Is(err, engine.ErrBudgetExceeded) {
		t.Fatalf("err = %v, want ErrBudgetExceeded", err)
	}
	if err := s.RaiseBudget("e1", domain.Budget{MaxCostUSD: 0.01}); err == nil {
		t.Error("a limit the run already reached must be refused")
	}
	if err := s.RaiseBudget("e1", domain.Budget{MaxTokens: 500}); err == nil {
		t.Error("a limit the run does not have must be refused: it would be a new, lower one")
	}
	if err := s.RaiseBudget("e1", domain.Budget{MaxCostUSD: 0.05}); err != nil {
		t.Fatal(err)
	}
	// What Settings say now changes the limit of a run too (ADR 0030), but not one
	// a person raised for this very run.
	fromSettings := func(o *engine.RunOptions) { o.Budget.MaxCostUSD = 0.01 }
	res, err := s.Resume(context.Background(), "e1", fromSettings)
	if err != nil || res.State != domain.ExecutionSucceeded || stub.startCount("A") != 1 || stub.startCount("B") != 1 {
		t.Errorf("res = %+v, err = %v; want B alone to run", res, err)
	}
}

// TestALimitIsRaisedFromTheOneInForce: Settings lowered the limit since the run
// started, so a value below the recorded one can still be a raise.
func TestALimitIsRaisedFromTheOneInForce(t *testing.T) {
	stub := newStub()
	stub.cost["A"] = 0.02
	s, _ := newScheduler(t, stub)
	wf := &domain.Workflow{ID: "line", Version: "1.0.0", Nodes: []domain.Node{node("A"), node("B")}, Edges: []domain.Edge{{From: "A", To: "B"}}}
	if _, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Budget: domain.Budget{MaxCostUSD: 1}}); err != nil {
		t.Fatal(err)
	}
	lowered := func(o *engine.RunOptions) { o.Budget.MaxCostUSD = 0.01 }
	if err := s.RaiseBudget("e1", domain.Budget{MaxCostUSD: 0.5}); err == nil {
		t.Error("0.5 is below the recorded limit of 1, so without Settings it raises nothing")
	}
	if err := s.RaiseBudget("e1", domain.Budget{MaxCostUSD: 0.5}, lowered); err != nil {
		t.Errorf("0.5 is above the limit in force: %v", err)
	}
}
