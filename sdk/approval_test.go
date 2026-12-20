package sdk_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/sdk"
)

// pausedRun runs the echo workflow without the unattended-mutation opt-in, so
// it pauses before the terminal call (REQ-RUNTIME-07).
func pausedRun(t *testing.T) *sdk.Execution {
	t.Helper()
	dir := t.TempDir()
	exec, err := echoWorkflow(t).Run(context.Background(), sdk.RunOptions{Workspace: dir, Tools: toolRegistry(dir)})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if res, err := exec.Wait(); !errors.Is(err, engine.ErrApprovalRequired) || res.State != domain.ExecutionPaused {
		t.Fatalf("Wait = %v, %v; want a run paused for approval", res.State, err)
	}
	return exec
}

// TestApproveResumesAPausedRun is REQ-SDK-09: a paused run lists its pending
// checkpoint, and approving it from Go runs the step to completion.
func TestApproveResumesAPausedRun(t *testing.T) {
	exec := pausedRun(t)
	pending, err := exec.PendingApprovals()
	if err != nil || len(pending) != 1 || pending[0].NodeID != "echo" || pending[0].Tool != "terminal" {
		t.Fatalf("PendingApprovals = %+v, %v; want the echo step's terminal checkpoint", pending, err)
	}
	resumed, err := exec.Approve(context.Background(), pending[0].CheckpointID)
	if err != nil {
		t.Fatalf("Approve: %v", err)
	}
	if ev := <-resumed.Events(); ev.Type != domain.ApprovalGranted {
		t.Errorf("resumed stream starts with %s, want the ApprovalGranted decision", ev.Type)
	}
	if res, err := resumed.Wait(); err != nil || res.State != domain.ExecutionSucceeded {
		t.Fatalf("resumed Wait = %v, %v; want succeeded", res.State, err)
	}
	out, err := sdk.Artifact[struct{ Stdout string }](resumed, "echo")
	if err != nil || out.Stdout != "hi from sdk\n" {
		t.Fatalf("Artifact = %+v, %v", out, err)
	}
	if _, err := exec.Approve(context.Background(), pending[0].CheckpointID); err == nil {
		t.Error("approving through the old handle again should fail: the run was already resumed")
	}
}

// TestRejectEndsAPausedRun: rejecting the checkpoint ends the run failed with
// ErrApprovalRejected, and the step never runs.
func TestRejectEndsAPausedRun(t *testing.T) {
	exec := pausedRun(t)
	pending, err := exec.PendingApprovals()
	if err != nil || len(pending) != 1 {
		t.Fatalf("PendingApprovals = %+v, %v", pending, err)
	}
	resumed, err := exec.Reject(context.Background(), pending[0].CheckpointID, "not on this branch")
	if err != nil {
		t.Fatalf("Reject: %v", err)
	}
	if res, err := resumed.Wait(); !errors.Is(err, engine.ErrApprovalRejected) || res.State != domain.ExecutionFailed {
		t.Fatalf("resumed Wait = %v, %v; want failed with ErrApprovalRejected", res.State, err)
	}
}

// TestArtifactOnAPausedRunNamesThePause: asking a paused run for a step's
// output says why there is none and what to do.
func TestArtifactOnAPausedRunNamesThePause(t *testing.T) {
	_, err := sdk.Artifact[map[string]any](pausedRun(t), "echo")
	if err == nil || !strings.Contains(err.Error(), "paused for approval") {
		t.Fatalf("Artifact err = %v, want it to name the approval pause", err)
	}
}
