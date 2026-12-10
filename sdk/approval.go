package sdk

import (
	"context"
	"fmt"
	"sort"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
)

// PendingApprovals lists the approval checkpoints a paused run is waiting on
// (REQ-RUNTIME-07): which step, which tool, and the mutation it would make. It
// waits for the run to stop first.
func (e *Execution) PendingApprovals() ([]engine.Approval, error) {
	_, _ = e.Wait() // only to let the run stop; its outcome is Wait's to report
	all, err := engine.Approvals(e.log, e.ID)
	if err != nil {
		return nil, fmt.Errorf("sdk: read approvals of %s: %w", e.ID, err)
	}
	var pending []engine.Approval
	for _, a := range all {
		if a.Status == "pending" {
			pending = append(pending, a)
		}
	}
	sort.Slice(pending, func(i, j int) bool { return pending[i].NodeID < pending[j].NodeID })
	return pending, nil
}

// Approve grants a pending checkpoint and resumes the paused run, returning the
// resumed Execution: same ID, its own Events and Wait. Steps that already
// finished are not run again. If the run reaches another mutating step, it
// pauses again and the returned Execution has a new checkpoint to decide.
func (e *Execution) Approve(ctx context.Context, checkpointID string) (*Execution, error) {
	return e.decide(ctx, checkpointID, domain.ApprovalGranted, "")
}

// Reject refuses a pending checkpoint, with an optional reason recorded in the
// log, and resumes the run so it ends: the step never runs and Wait returns
// engine.ErrApprovalRejected.
func (e *Execution) Reject(ctx context.Context, checkpointID, reason string) (*Execution, error) {
	return e.decide(ctx, checkpointID, domain.ApprovalRejected, reason)
}

func (e *Execution) decide(ctx context.Context, checkpointID string, decision domain.EventType, reason string) (*Execution, error) {
	if res, _ := e.Wait(); res == nil || res.State != domain.ExecutionPaused {
		return nil, fmt.Errorf("sdk: execution %s is not paused for approval", e.ID)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.resumed {
		return nil, fmt.Errorf("sdk: execution %s was already resumed; decide on the Execution that Approve or Reject returned", e.ID)
	}
	// Counted before the decision, so the resumed stream starts with it.
	seen, err := e.log.ReadAll(e.ID)
	if err != nil {
		return nil, fmt.Errorf("sdk: read events of %s: %w", e.ID, err)
	}
	if _, appended, err := engine.DecideApproval(e.log, e.ID, checkpointID, decision, reason, ""); err != nil {
		return nil, fmt.Errorf("sdk: checkpoint %s: %w", checkpointID, err)
	} else if !appended {
		return nil, fmt.Errorf("sdk: checkpoint %s was already decided", checkpointID)
	}
	e.resumed = true
	next := newExecution(e.ID, e.def, e.store, e.log, e.sched)
	next.start(func() (*engine.Result, error) { return e.sched.Resume(ctx, e.ID) }, len(seen))
	return next, nil
}
