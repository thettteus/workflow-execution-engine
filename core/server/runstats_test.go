package server

import (
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
)

func TestSummarizeSplitsTimeSpendAndFailure(t *testing.T) {
	start := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	at := func(second int, typ domain.EventType, node string, payload map[string]any) domain.Event {
		return domain.Event{Type: typ, NodeID: node, Timestamp: start.Add(time.Duration(second) * time.Second), Payload: payload}
	}
	events := []domain.Event{
		at(0, domain.ExecutionStarted, "", map[string]any{"workflow": "fix", "version": "1.0.0"}),
		at(0, domain.WorkerStarted, "fetch", nil),
		at(0, domain.ToolCalled, "fetch", nil),
		at(2, domain.WorkerFinished, "fetch", map[string]any{"costUsd": 0.0}),
		// Two AI steps at once: the clock counts once, the spend per step.
		at(2, domain.WorkerStarted, "fix", nil),
		at(2, domain.WorkerStarted, "review", nil),
		at(5, domain.WorkerFinished, "review", map[string]any{"costUsd": 0.25}),
		at(7, domain.WorkerFinished, "fix", map[string]any{"costUsd": 0.5}),
		at(7, domain.WorkerStarted, "push", nil),
		at(7, domain.ApprovalRequested, "push", nil),
		at(7, domain.ExecutionFinished, "", map[string]any{"state": "paused"}),
		at(67, domain.ApprovalGranted, "push", nil),
		// Nothing runs while the run is stopped.
		at(100, domain.WorkerStarted, "push", nil),
		at(100, domain.ToolCalled, "push", nil),
		at(101, domain.Failure, "push", map[string]any{"error": `http: host "example.com" is not on the workflow domain allowlist`}),
		at(101, domain.Failure, "notify", map[string]any{"error": "context canceled"}),
		at(101, domain.ExecutionFinished, "", map[string]any{"state": "failed"}),
	}
	got := summarize("run", events)
	if got.AIMs != 5000 || got.ToolMs != 3000 || got.WaitMs != 60000 {
		t.Errorf("ai/tool/wait = %d/%d/%d ms, want 5000/3000/60000", got.AIMs, got.ToolMs, got.WaitMs)
	}
	if len(got.StepCostUSD) != 2 || got.StepCostUSD["fix"] != 0.5 || got.StepCostUSD["review"] != 0.25 {
		t.Errorf("StepCostUSD = %v, want fix 0.5 and review 0.25", got.StepCostUSD)
	}
	if got.FailedStep != "push" || got.FailureReason != "Host or command not allowed" {
		t.Errorf("failure = %q %q, want push, Host or command not allowed", got.FailedStep, got.FailureReason)
	}
	// Resumed after the failure: the run is going again, so nothing failed yet.
	if got := summarize("run", append(events, at(110, domain.WorkerStarted, "push", nil))); got.FailureReason != "" {
		t.Errorf("a running run has failure reason %q", got.FailureReason)
	}
}

// The step a person rejected ends with a Failure of its own, which does not hide
// that a person stopped the run.
func TestSummarizeNamesARejectedChange(t *testing.T) {
	got := summarize("run", []domain.Event{
		{Type: domain.ExecutionStarted},
		{Type: domain.ApprovalRequested, NodeID: "push"},
		{Type: domain.ApprovalRejected, NodeID: "push"},
		{Type: domain.WorkerStarted, NodeID: "push"},
		{Type: domain.Failure, NodeID: "push", Payload: map[string]any{"error": engine.ErrApprovalRejected.Error() + `: node "push" checkpoint c1 was rejected`}},
		{Type: domain.ExecutionFinished, Payload: map[string]any{"state": "failed"}},
	})
	if got.FailedStep != "push" || got.FailureReason != "Change rejected in review" {
		t.Errorf("failure = %q %q, want push, Change rejected in review", got.FailedStep, got.FailureReason)
	}
}

// The reason is the one of the last stretch of a run, and what stopped it is not
// hidden by a step that failed while the run was already stopping.
func TestSummarizeNamesWhatStoppedTheRun(t *testing.T) {
	failed := domain.Event{Type: domain.ExecutionFinished, Payload: map[string]any{"state": "failed"}}
	boom := domain.Event{Type: domain.Failure, NodeID: "b", Payload: map[string]any{"error": "git add failed (exit 1): x"}}
	limit := domain.Event{Type: domain.BudgetExceeded}
	start := domain.Event{Type: domain.ExecutionStarted}
	for want, events := range map[string][]domain.Event{
		"Budget limit reached": {start, limit, boom, failed},
		"Command failed":       {start, limit, failed, {Type: domain.BudgetRaised}, {Type: domain.WorkerStarted, NodeID: "b"}, boom, failed},
		"Other error":          {start, boom, failed, {Type: domain.WorkerStarted, NodeID: "c"}, failed},
	} {
		if got := summarize("run", events); got.FailureReason != want {
			t.Errorf("reason = %q, want %q", got.FailureReason, want)
		}
	}
}

func TestFailureReason(t *testing.T) {
	coded := func(kind, code string) map[string]any {
		// The likely fix is part of the text, so it must not decide the reason.
		return map[string]any{"error": "tool call failed; likely fix: check the sandbox allowlist",
			"diagnostic": map[string]any{"kind": kind, "code": code}}
	}
	for want, ev := range map[string]domain.Event{
		"Budget limit reached":                    {Type: domain.BudgetExceeded},
		"Change rejected in review":               {Type: domain.ApprovalRejected},
		"AI provider not connected":               {Payload: coded("provider", "provider_not_configured")},
		"AI provider rejected the request":        {Payload: coded("provider", "provider_fatal")},
		"AI provider unavailable or rate limited": {Payload: map[string]any{"error": "openai: status 429: {}"}},
		"AI output in the wrong format":           {Payload: coded("validation", "contract_violation")},
		"AI answer cut at its output limit":       {Payload: coded("validation", "output_limit")},
		"Missing input":                           {Payload: coded("validation", "tool_input_unresolved")},
		"File not found":                          {Payload: map[string]any{"error": "open go.mod: no such file or directory"}},
		"Command failed":                          {Payload: map[string]any{"error": "git add failed (exit 1): x"}},
		"Web request failed":                      {Payload: map[string]any{"error": "http: request failed: Get"}},
		"Other error":                             {Payload: coded("tool", "tool_execution_failed")},
	} {
		if got := failureReason(ev); got != want {
			t.Errorf("failureReason(%v) = %q, want %q", ev.Payload, got, want)
		}
	}
}
