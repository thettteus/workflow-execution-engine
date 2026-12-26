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
	"github.com/thettteus/workflow-execution-engine/core/contract"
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

func reviseWorkers() map[string]domain.Worker {
	return map[string]domain.Worker{"reviewer@1.0.0": scoreWorker(0), "fixer@1.0.0": {
		ID: "fixer", Version: "1.0.0", Objective: "write the fix",
		Contract: domain.Contract{Goal: "fix", OutputSchema: map[string]any{
			"type": "object", "required": []any{"content"},
			"properties": map[string]any{"content": map[string]any{"type": "string", "minLength": 1}},
		}},
		Model: domain.ModelConfig{Model: "gpt-4o-mini"},
	}}
}

func reviseScheduler(t *testing.T, prov *fakeProvider) (*engine.Scheduler, *eventlog.Log, string) {
	t.Helper()
	base := t.TempDir()
	root := filepath.Join(base, "workspace")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	workers := engine.MapWorkerSource(reviseWorkers())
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

// TestApprovingAnEditedWrite is ADR 0026: the person's text replaces the text
// the model proposed, the write goes ahead without a second question, and a
// later step that reads the same output gets the text the person approved.
func TestApprovingAnEditedWrite(t *testing.T) {
	prov := &fakeProvider{outputs: []string{`{"score":1,"issues":[]}`, `{"content":"v1","note":"<kept> 12345678901234567890"}`}}
	s, log, root := reviseScheduler(t, prov)
	wf := reviseWorkflow()
	wf.Nodes = append(wf.Nodes, domain.Node{ID: "copy", Tool: &domain.ToolCall{ToolName: "filesystem", Input: map[string]any{
		"op": "write", "path": "copy.txt", "content": "${fixer.content}",
	}}})
	wf.Edges = append(wf.Edges, domain.Edge{From: "write", To: "copy"}, domain.Edge{From: "fixer", To: "copy"})
	ctx, st := context.Background(), store.New(filepath.Dir(root))

	if _, err := s.Run(ctx, wf, engine.RunOptions{ExecutionID: "e1", Workers: reviseWorkers()}); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("Run err = %v, want approval required", err)
	}
	first, _ := lastCheckpoint(t, log, "e1")
	approvals, _ := engine.Approvals(log, "e1")
	if got := approvals[first].Edit; got != "fixer" {
		t.Fatalf("Edit = %q, want the step whose text is written", got)
	}

	var broken *contract.ViolationError
	if _, _, err := engine.ApproveEdited(log, st, "e1", first, ""); !errors.As(err, &broken) {
		t.Fatalf("an empty text breaks the fixer's contract: err = %v", err)
	}
	if approvals, _ = engine.Approvals(log, "e1"); approvals[first].Status != "pending" {
		t.Fatalf("a refused edit decided the checkpoint: %+v", approvals[first])
	}

	const text = "<mine> & \u00e9\n"
	a, appended, err := engine.ApproveEdited(log, st, "e1", first, text)
	if err != nil || !appended || a.Status != "granted" {
		t.Fatalf("ApproveEdited = %+v, %v, %v", a, appended, err)
	}
	if _, appended, err = engine.ApproveEdited(log, st, "e1", first, text); err == nil || appended {
		t.Fatal("a decided checkpoint took a second edit")
	}

	if _, err := s.Resume(ctx, "e1"); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("Resume err = %v, want the second write to ask", err)
	}
	if data, _ := os.ReadFile(filepath.Join(root, "out.txt")); string(data) != text {
		t.Fatalf("out.txt = %q, want the person's text", data)
	}
	second, requests := lastCheckpoint(t, log, "e1")
	if requests != 2 {
		t.Fatalf("approvals requested = %d, want 2: the edited write must not ask twice", requests)
	}
	if _, _, err := engine.DecideApproval(log, "e1", second, domain.ApprovalGranted, "", ""); err != nil {
		t.Fatal(err)
	}
	if res, err := s.Resume(ctx, "e1"); err != nil || res.State != domain.ExecutionSucceeded {
		t.Fatalf("Resume = %v, %v; want succeeded", res, err)
	}
	if data, _ := os.ReadFile(filepath.Join(root, "copy.txt")); string(data) != text {
		t.Fatalf("copy.txt = %q, want the text the person approved", data)
	}
	if prov.callCount() != 2 {
		t.Fatalf("model calls = %d, want 2: an edit runs no model", prov.callCount())
	}

	// The record says who wrote the text and keeps the model's own version.
	events, _ := log.ReadAll("e1")
	var hashes []string
	for _, ev := range events {
		if ev.Type == domain.ArtifactCreated && ev.NodeID == "fixer" {
			hashes = append(hashes, ev.Payload["hash"].(string))
		}
	}
	if len(hashes) != 2 {
		t.Fatalf("fixer outputs = %d, want the model's and the edited one", len(hashes))
	}
	edited, _ := st.Get(hashes[1])
	if !strings.Contains(string(edited), `"note":"<kept> 12345678901234567890"`) {
		t.Fatalf("the edit changed another field: %s", edited)
	}
	if err := log.Verify("e1"); err != nil {
		t.Fatalf("the log no longer verifies: %v", err)
	}
}

// TestOnlyAWholeWorkerOutputCanBeEdited: a text the workflow itself writes has
// no output to change, so the checkpoint offers no edit.
func TestOnlyAWholeWorkerOutputCanBeEdited(t *testing.T) {
	prov := &fakeProvider{outputs: []string{`{"score":1,"issues":[]}`, `{"content":"v1"}`}}
	s, log, root := reviseScheduler(t, prov)
	wf := reviseWorkflow()
	wf.Nodes[2].Tool.Input["content"] = "written by the workflow"
	if _, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", Workers: reviseWorkers()}); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("Run err = %v", err)
	}
	id, _ := lastCheckpoint(t, log, "e1")
	if approvals, _ := engine.Approvals(log, "e1"); approvals[id].Edit != "" {
		t.Fatalf("Edit = %q, want none", approvals[id].Edit)
	}
	if _, _, err := engine.ApproveEdited(log, store.New(filepath.Dir(root)), "e1", id, "mine"); err == nil {
		t.Fatal("an edit without a step to change was accepted")
	}
	if approvals, _ := engine.Approvals(log, "e1"); approvals[id].Status != "pending" {
		t.Fatalf("a refused edit decided the checkpoint: %+v", approvals[id])
	}
}

// TestAStepSentBackAsksWhateverStands: once a person asked for changes in a run,
// the new proposal comes back to them, even if they let the same step stand in
// another run meanwhile (ADR 0027).
func TestAStepSentBackAsksWhateverStands(t *testing.T) {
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
	s.Standing = func(string) (engine.Standing, bool) { return engine.Standing{ExecutionID: "e0"}, true }
	if _, err := s.ResumeFrom(ctx, "e1", "fixer"); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("ResumeFrom err = %v, want the revised proposal to ask", err)
	}
	if second, requests := lastCheckpoint(t, log, "e1"); second == first || requests != 2 {
		t.Fatalf("checkpoint %s after %d requests, want a second one", second, requests)
	}
}
