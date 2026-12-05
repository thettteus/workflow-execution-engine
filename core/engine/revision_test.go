package engine_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/cache"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/store"
	"github.com/thettteus/workflow-execution-engine/core/tool"
	"github.com/thettteus/workflow-execution-engine/core/tool/filesystem"
)

// reviseWorkflow is review -> fixer -> write, with review also feeding write,
// so write has two upstream Workers and names fixer with revise.
func reviseWorkflow() *domain.Workflow {
	onlyReview := &domain.ContextPolicy{Mode: domain.ContextArtifacts, Params: &domain.ContextPolicyParams{Artifacts: []string{"review"}}}
	return &domain.Workflow{
		ID: "revise", Version: "1.0.0",
		Nodes: []domain.Node{
			{ID: "review", Worker: "reviewer@1.0.0"},
			{ID: "fixer", Worker: "fixer@1.0.0", ContextPolicy: onlyReview},
			{ID: "write", Revise: "fixer", Tool: &domain.ToolCall{ToolName: "filesystem", Input: map[string]any{
				"op": "write", "path": "out.txt", "content": "${fixer.content}",
			}}},
		},
		Edges: []domain.Edge{{From: "review", To: "fixer"}, {From: "fixer", To: "write"}, {From: "review", To: "write"}},
	}
}

func reviseScheduler(t *testing.T, prov *fakeProvider) (*engine.Scheduler, *eventlog.Log, string) {
	t.Helper()
	base := t.TempDir()
	root := filepath.Join(base, "workspace")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	fixer := domain.Worker{
		ID: "fixer", Version: "1.0.0", Objective: "write the fix",
		Contract: domain.Contract{Goal: "fix", OutputSchema: map[string]any{
			"type": "object", "required": []any{"content"},
			"properties": map[string]any{"content": map[string]any{"type": "string"}},
		}},
		Model: domain.ModelConfig{Model: "gpt-4o-mini"},
	}
	workers := engine.MapWorkerSource{"reviewer@1.0.0": scoreWorker(0), "fixer@1.0.0": fixer}
	tools := tool.NewRegistry()
	tools.Register(filesystem.New(root))
	d := engine.NewDispatchExecutor(engine.NewWorkerExecutor(workers, fakeRegistry(prov)), engine.NewToolExecutor(tools))
	log := eventlog.New(base)
	return engine.New(d, store.New(base), log, cache.New(base)), log, root
}

func lastCheckpoint(t *testing.T, log *eventlog.Log, execID string) (string, int) {
	t.Helper()
	events, err := log.ReadAll(execID)
	if err != nil {
		t.Fatal(err)
	}
	id, n := "", 0
	for _, ev := range events {
		if ev.Type == domain.ApprovalRequested {
			id, _ = ev.Payload["checkpointId"].(string)
			n++
		}
	}
	return id, n
}

func decide(t *testing.T, log *eventlog.Log, execID string, ty domain.EventType, payload map[string]any) {
	t.Helper()
	if err := log.Append(execID, domain.Event{Type: ty, ExecutionID: execID, NodeID: "write", Timestamp: time.Now().UTC(), Payload: payload}); err != nil {
		t.Fatal(err)
	}
}

// TestChangeRequestRevisesOnlyTheTargetAndApprovesTheNewProposal is ADR 0019:
// the target re-runs with its previous output and the feedback (admitted past
// its context policy, and not served from the cache), the review is reused,
// the new proposal pauses at a new checkpoint, and approving it applies it.
func TestChangeRequestRevisesOnlyTheTargetAndApprovesTheNewProposal(t *testing.T) {
	prov := &fakeProvider{outputs: []string{`{"score":1,"issues":[]}`, `{"content":"v1"}`, `{"content":"v2"}`}}
	s, log, root := reviseScheduler(t, prov)
	wf := reviseWorkflow()
	ctx := context.Background()

	if _, err := s.Run(ctx, wf, engine.RunOptions{ExecutionID: "e1"}); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("Run err = %v, want approval required", err)
	}
	first, _ := lastCheckpoint(t, log, "e1")
	target, ok := engine.RevisionTarget(wf, "write")
	if !ok || target != "fixer" {
		t.Fatalf("RevisionTarget = %q, %v; want fixer", target, ok)
	}
	decide(t, log, "e1", domain.ApprovalChangesRequested, map[string]any{
		"checkpointId": first, "tool": "filesystem", "revise": target, "round": 1, "feedback": "Write v2 instead.",
	})

	res, err := s.ResumeFrom(ctx, "e1", target)
	if !errors.Is(err, engine.ErrApprovalRequired) || res.State != domain.ExecutionPaused {
		t.Fatalf("ResumeFrom = %v, %v; want paused for approval", res.State, err)
	}
	if prov.callCount() != 3 {
		t.Fatalf("model calls = %d, want 3 (review reused, fixer re-run once)", prov.callCount())
	}
	revised := prov.messages(2)[1].Content
	for _, want := range []string{"your previous output", `{"content":"v1"}`, "reviewer feedback", "Write v2 instead."} {
		if !strings.Contains(revised, want) {
			t.Errorf("revised fixer context lacks %q:\n%s", want, revised)
		}
	}
	second, _ := lastCheckpoint(t, log, "e1")
	if second == first {
		t.Fatal("a changed proposal must pause at a new checkpoint")
	}

	decide(t, log, "e1", domain.ApprovalGranted, map[string]any{"checkpointId": second, "tool": "filesystem", "status": "granted"})
	if res, err := s.Resume(ctx, "e1"); err != nil || res.State != domain.ExecutionSucceeded {
		t.Fatalf("Resume = %v, %v; want succeeded", res.State, err)
	}
	if data, _ := os.ReadFile(filepath.Join(root, "out.txt")); string(data) != "v2" {
		t.Fatalf("out.txt = %q, want the revised v2", data)
	}
	if prov.callCount() != 3 {
		t.Fatalf("approval re-ran a model: calls = %d", prov.callCount())
	}
}

// TestUnchangedProposalIsRequestedAgain: when the revised output proposes the
// same change, the same checkpoint asks the person again instead of pausing
// silently.
func TestUnchangedProposalIsRequestedAgain(t *testing.T) {
	prov := &fakeProvider{outputs: []string{`{"score":1,"issues":[]}`, `{"content":"v1"}`}}
	s, log, _ := reviseScheduler(t, prov)
	ctx := context.Background()
	if _, err := s.Run(ctx, reviseWorkflow(), engine.RunOptions{ExecutionID: "e1"}); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("Run err = %v", err)
	}
	first, _ := lastCheckpoint(t, log, "e1")
	decide(t, log, "e1", domain.ApprovalChangesRequested, map[string]any{
		"checkpointId": first, "tool": "filesystem", "revise": "fixer", "round": 1, "feedback": "Try again.",
	})
	if _, err := s.ResumeFrom(ctx, "e1", "fixer"); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("ResumeFrom err = %v", err)
	}
	again, requests := lastCheckpoint(t, log, "e1")
	if again != first || requests != 2 {
		t.Fatalf("checkpoint %s requested %d times, want %s twice", again, requests, first)
	}
}

func TestRevisionTarget(t *testing.T) {
	wf := reviseWorkflow()
	if got, ok := engine.RevisionTarget(wf, "fixer"); !ok || got != "review" {
		t.Errorf("only upstream Worker: got %q, %v; want review", got, ok)
	}
	wf.Nodes[2].Revise = ""
	if got, ok := engine.RevisionTarget(wf, "write"); ok {
		t.Errorf("two upstream Workers without revise: got %q, want none", got)
	}
	if got, ok := engine.RevisionTarget(wf, "review"); ok {
		t.Errorf("no upstream Worker: got %q, want none", got)
	}
}

// TestResumeAfterAChangeRequestRevisesTheTarget: a plain Resume after a change
// request (what a restart that interrupted the revision leaves to the person)
// re-runs the revision target with the feedback; it never reuses the output
// the reviewer asked to change.
func TestResumeAfterAChangeRequestRevisesTheTarget(t *testing.T) {
	prov := &fakeProvider{outputs: []string{`{"score":1,"issues":[]}`, `{"content":"v1"}`, `{"content":"v2"}`}}
	s, log, _ := reviseScheduler(t, prov)
	ctx := context.Background()
	if _, err := s.Run(ctx, reviseWorkflow(), engine.RunOptions{ExecutionID: "e1"}); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("Run err = %v", err)
	}
	first, _ := lastCheckpoint(t, log, "e1")
	decide(t, log, "e1", domain.ApprovalChangesRequested, map[string]any{
		"checkpointId": first, "tool": "filesystem", "revise": "fixer", "round": 1, "feedback": "Write v2 instead.",
	})
	if _, err := s.Resume(ctx, "e1"); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("Resume err = %v", err)
	}
	if prov.callCount() != 3 {
		t.Fatalf("model calls = %d, want 3 (the fixer revised, the review reused)", prov.callCount())
	}
	if second, _ := lastCheckpoint(t, log, "e1"); second == first {
		t.Fatal("Resume reused the output the reviewer asked to change")
	}
}
