package engine

import (
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
)

// TestActiveDurationSkipsPausedTime is REQ-BUDGET-04's pause policy: a resumed
// execution keeps the active time of its earlier segments, and the wait after
// each segment's ExecutionFinished (an approval pause) does not count.
func TestActiveDurationSkipsPausedTime(t *testing.T) {
	t0 := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	at := func(typ domain.EventType, ms int) domain.Event {
		return domain.Event{Type: typ, Timestamp: t0.Add(time.Duration(ms) * time.Millisecond)}
	}
	events := []domain.Event{
		at(domain.ExecutionStarted, 0),
		at(domain.WorkerFinished, 300),
		at(domain.ApprovalRequested, 400),
		at(domain.ExecutionFinished, 450), // paused: segment 1 used 450ms
		at(domain.ApprovalGranted, 3_600_000),
		at(domain.WorkerFinished, 3_600_200),
		at(domain.ExecutionFinished, 3_600_250), // segment 2 used 250ms
		at(domain.BudgetRaised, 7_200_000),
		at(domain.WorkerStarted, 9_000_000), // the resume it was for came later
	}
	if got, want := activeDuration(events), 700*time.Millisecond; got != want {
		t.Errorf("activeDuration = %v, want %v (an hour paused must not count)", got, want)
	}

	// A crash: the process died after 200ms; `wee serve` reconciled it a day
	// later. The downtime before the reconcile events must not count.
	crashed := []domain.Event{
		at(domain.ExecutionStarted, 0),
		at(domain.WorkerFinished, 200),
		{Type: domain.Cancelled, Timestamp: t0.Add(24 * time.Hour), Payload: map[string]any{"reason": "interrupted: wee serve restarted"}},
		{Type: domain.ExecutionFinished, Timestamp: t0.Add(24 * time.Hour), Payload: map[string]any{"state": "cancelled", "reason": "interrupted"}},
	}
	if got, want := activeDuration(crashed), 200*time.Millisecond; got != want {
		t.Errorf("activeDuration after a crash = %v, want %v (downtime must not count)", got, want)
	}

	b := newBudgetTracker(domain.Budget{MaxDurationMs: 1000}, func() time.Time { return t0 })
	b.seedElapsed(activeDuration(events))
	if got := b.deadline(); !got.Equal(t0.Add(300 * time.Millisecond)) {
		t.Errorf("deadline after resume = %v, want 300ms of allowance left", got.Sub(t0))
	}
}
