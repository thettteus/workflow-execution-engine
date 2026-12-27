package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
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

// fixerExec answers the Worker node "fixer" with v1, v2, ... per call, and
// runs tool nodes for real. feedback keeps the review context each call saw.
type fixerExec struct {
	tools    *engine.ToolExecutor
	mu       sync.Mutex
	calls    int
	feedback []string
}

func (e *fixerExec) Execute(ctx context.Context, req engine.NodeRequest) (engine.NodeResult, error) {
	return e.ExecuteWithEmit(ctx, req, func(domain.EventType, map[string]any) {})
}

func (e *fixerExec) ExecuteWithEmit(ctx context.Context, req engine.NodeRequest, emit func(domain.EventType, map[string]any)) (engine.NodeResult, error) {
	if req.Node.Tool != nil {
		return e.tools.ExecuteWithEmit(ctx, req, emit)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.calls++
	seen := ""
	for _, in := range req.Inputs {
		if in.Revision && in.FromNode == "reviewer feedback" {
			seen = string(in.Content)
		}
	}
	e.feedback = append(e.feedback, seen)
	return engine.NodeResult{Content: []byte(fmt.Sprintf(`{"content":"v%d"}`, e.calls)), Type: domain.ArtifactJSON}, nil
}

func reviewServer(t *testing.T) (*Server, *eventlog.Log, *fixerExec, string) {
	t.Helper()
	ws := t.TempDir()
	root := filepath.Join(ws, "repo")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	tools := tool.NewRegistry()
	tools.Register(filesystem.New(root))
	exec := &fixerExec{tools: engine.NewToolExecutor(tools)}
	wf := &domain.Workflow{
		ID: "fix", Version: "1.0.0",
		Nodes: []domain.Node{
			{ID: "fixer", Worker: "fixer@1.0.0"},
			{ID: "write", Tool: &domain.ToolCall{ToolName: "filesystem", Input: map[string]any{
				"op": "write", "path": "out.txt", "content": "${fixer.content}",
			}}},
		},
		Edges: []domain.Edge{{From: "fixer", To: "write"}},
	}
	asm := func(_ string, _ *domain.ModelConfig) (*Assembly, error) {
		return &Assembly{Scheduler: engine.New(exec, store.New(ws), eventlog.New(ws), cache.New(ws)), Workflow: wf}, nil
	}
	s := New(Config{Workspace: ws, Assemble: asm, NewID: func(string) string { return "fix-e1" }, DefaultCache: engine.CacheOff})
	return s, eventlog.New(ws), exec, root
}

// pendingApproval waits until the run has finished `segments` times and
// returns its pending checkpoint.
func pendingApproval(t *testing.T, s *Server, log *eventlog.Log, segments int) Approval {
	t.Helper()
	for i := 0; i < 600; i++ {
		events, _ := log.ReadAll("fix-e1")
		finished := 0
		for _, ev := range events {
			if ev.Type == domain.ExecutionFinished {
				finished++
			}
		}
		if finished == segments && !s.runs.running("fix-e1") {
			approvals, err := s.approvals("fix-e1")
			if err != nil {
				t.Fatal(err)
			}
			for _, a := range approvals {
				if a.Status == "pending" {
					return a
				}
			}
			t.Fatalf("no pending approval after %d segments: %+v", segments, approvals)
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for segment %d", segments)
	return Approval{}
}

// TestRequestChangesRevisesTheWorkerUntilTheBound is ADR 0019 at the control
// plane: a change request re-runs the fixer with the feedback and pauses at a
// new checkpoint; decisions survive a restart; the fourth request for the same
// target is refused; approving applies the last proposal.
func TestRequestChangesRevisesTheWorkerUntilTheBound(t *testing.T) {
	s, log, exec, root := reviewServer(t)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	url := func(a Approval, decision string) string {
		return ts.URL + "/api/executions/fix-e1/approvals/" + a.CheckpointID + "/" + decision
	}

	post(t, ts.URL+"/api/run", `{"workflow":"fix.yaml"}`)
	a := pendingApproval(t, s, log, 1)
	if a.Revise != "fixer" || a.RoundsLeft != engine.MaxRevisionRounds {
		t.Fatalf("approval = %+v, want revise fixer with %d rounds left", a, engine.MaxRevisionRounds)
	}
	if got := post(t, url(a, "request-changes"), `{}`); got != http.StatusBadRequest {
		t.Fatalf("request-changes without feedback = %d, want 400", got)
	}
	long, _ := json.Marshal(map[string]string{"feedback": strings.Repeat("x", maxFeedbackChars+1)})
	if got := post(t, url(a, "request-changes"), string(long)); got != http.StatusBadRequest {
		t.Fatalf("over-long feedback = %d, want 400", got)
	}

	for round := 1; round <= engine.MaxRevisionRounds; round++ {
		body := fmt.Sprintf(`{"feedback":"round %d: tighten it"}`, round)
		if got := post(t, url(a, "request-changes"), body); got != http.StatusAccepted {
			t.Fatalf("round %d request-changes = %d, want 202", round, got)
		}
		if got := post(t, url(a, "approve"), ``); got != http.StatusConflict {
			t.Fatalf("approving a checkpoint with changes requested = %d, want 409", got)
		}
		next := pendingApproval(t, s, log, round+1)
		if next.CheckpointID == a.CheckpointID {
			t.Fatalf("round %d: the revised proposal reused checkpoint %s", round, a.CheckpointID)
		}
		a = next
	}
	if got := exec.feedback[len(exec.feedback)-1]; !strings.Contains(got, "round 1: tighten it") || !strings.Contains(got, "round 3: tighten it") {
		t.Fatalf("last revision saw feedback %q, want every round", got)
	}

	// A restarted service sees the same decisions and refuses a fourth round.
	s2 := New(Config{Workspace: s.workspace, Assemble: s.assemble, NewID: s.newID, DefaultCache: engine.CacheOff})
	s2.Reconcile()
	ts2 := httptest.NewServer(s2.Handler())
	defer ts2.Close()
	approvals, _ := s2.approvals("fix-e1")
	if got := approvals[a.CheckpointID]; got.Status != "pending" || got.RoundsLeft != 0 {
		t.Fatalf("after restart = %+v, want pending with 0 rounds left", got)
	}
	fourth := ts2.URL + "/api/executions/fix-e1/approvals/" + a.CheckpointID + "/request-changes"
	if got := post(t, fourth, `{"feedback":"once more"}`); got != http.StatusConflict {
		t.Fatalf("fourth request-changes = %d, want 409", got)
	}
	if got := post(t, ts2.URL+"/api/executions/fix-e1/approvals/"+a.CheckpointID+"/approve", ``); got != http.StatusAccepted {
		t.Fatalf("approve = %d, want 202", got)
	}
	waitForState(t, log, "fix-e1", string(domain.ExecutionSucceeded))
	if data, _ := os.ReadFile(filepath.Join(root, "out.txt")); string(data) != "v4" {
		t.Fatalf("out.txt = %q, want the last proposal v4", data)
	}
}

func TestRejectRecordsAnOptionalReason(t *testing.T) {
	s, log, _, _ := reviewServer(t)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	post(t, ts.URL+"/api/run", `{"workflow":"fix.yaml"}`)
	a := pendingApproval(t, s, log, 1)
	base := ts.URL + "/api/executions/fix-e1/approvals/" + a.CheckpointID + "/reject"
	long, _ := json.Marshal(map[string]string{"reason": strings.Repeat("x", maxReasonChars+1)})
	if got := post(t, base, string(long)); got != http.StatusBadRequest {
		t.Fatalf("over-long reason = %d, want 400", got)
	}
	if got := post(t, base, `{"reason":"wrong file"}`); got != http.StatusAccepted {
		t.Fatalf("reject = %d, want 202", got)
	}
	waitForState(t, log, "fix-e1", string(domain.ExecutionFailed))
	events, _ := log.ReadAll("fix-e1")
	for _, ev := range events {
		if ev.Type == domain.ApprovalRejected {
			if ev.Payload["reason"] != "wrong file" {
				t.Fatalf("rejection payload = %v", ev.Payload)
			}
			return
		}
	}
	t.Fatal("no ApprovalRejected event")
}

// TestRestartDuringARevisionLeavesTheRunResumable: a service that stops while
// a decision's resume runs leaves a log that ends after the pause's
// ExecutionFinished. Reconcile settles it as cancelled, so it is not shown
// waiting for a decision nobody can make, and resuming it revises the target.
func TestRestartDuringARevisionLeavesTheRunResumable(t *testing.T) {
	s, log, exec, _ := reviewServer(t)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	post(t, ts.URL+"/api/run", `{"workflow":"fix.yaml"}`)
	a := pendingApproval(t, s, log, 1)

	// What the control plane records before the process stops mid-revision.
	now := time.Now().UTC()
	for _, ev := range []domain.Event{
		{Type: domain.ApprovalChangesRequested, NodeID: "write", Payload: map[string]any{
			"checkpointId": a.CheckpointID, "tool": "filesystem", "status": "changes-requested",
			"revise": "fixer", "round": 1, "feedback": "Name the constant.",
		}},
		{Type: domain.WorkerStarted, NodeID: "fixer"},
	} {
		ev.ExecutionID, ev.Timestamp = "fix-e1", now
		if err := log.Append("fix-e1", ev); err != nil {
			t.Fatal(err)
		}
	}

	if got := s.summarize("fix-e1").State; got != "running" {
		t.Fatalf("state during the revision = %q, want running", got)
	}

	s2 := New(Config{Workspace: s.workspace, Assemble: s.assemble, NewID: s.newID, DefaultCache: engine.CacheOff})
	s2.Reconcile()
	if got := s2.summarize("fix-e1").State; got != string(domain.ExecutionCancelled) {
		t.Fatalf("state after restart = %q, want cancelled (resumable)", got)
	}
	ts2 := httptest.NewServer(s2.Handler())
	defer ts2.Close()
	if got := post(t, ts2.URL+"/api/executions/fix-e1/retry", ``); got != http.StatusOK {
		t.Fatalf("resume = %d, want 200", got)
	}
	next := pendingApproval(t, s2, log, 3)
	if next.CheckpointID == a.CheckpointID {
		t.Fatal("resume asked about the proposal the reviewer wanted changed")
	}
	if got := exec.feedback[len(exec.feedback)-1]; !strings.Contains(got, "Name the constant.") {
		t.Fatalf("the revision saw feedback %q", got)
	}
}

// TestApproveWithAnEdit is ADR 0026 at the control plane: the text the person
// sends is what the step writes, and only an approval can carry one.
func TestApproveWithAnEdit(t *testing.T) {
	s, log, _, root := reviewServer(t)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	post(t, ts.URL+"/api/run", `{"workflow":"fix.yaml"}`)
	a := pendingApproval(t, s, log, 1)
	if a.Edit != "fixer" {
		t.Fatalf("approval = %+v, want the fixer's text open to an edit", a)
	}
	url := ts.URL + "/api/executions/fix-e1/approvals/" + a.CheckpointID
	if got := post(t, url+"/reject", `{"edit":"mine"}`); got != http.StatusBadRequest {
		t.Fatalf("a rejection with an edit = %d, want 400", got)
	}
	// A reviewed file is often larger than the notes the other decisions carry.
	text := strings.Repeat("a line the person wrote\n", 10_000)
	body, _ := json.Marshal(map[string]string{"edit": text})
	if got := post(t, url+"/approve", string(body)); got != http.StatusAccepted {
		t.Fatalf("approve with an edit = %d, want 202", got)
	}
	waitForState(t, log, "fix-e1", string(domain.ExecutionSucceeded))
	if data, _ := os.ReadFile(filepath.Join(root, "out.txt")); string(data) != text {
		t.Fatalf("out.txt has %d bytes, want the person's %d", len(data), len(text))
	}
}

// TestAnApprovalCanStandForLaterRuns is ADR 0027 at the control plane: an
// approval of a saved workflow answers in its later runs, also after a restart,
// until the person takes it back, or the step is gone or does something else. A
// copy starts with none.
func TestAnApprovalCanStandForLaterRuns(t *testing.T) {
	s, log, _, root := reviewServer(t)
	runs := 0
	s.newID = func(string) string { runs++; return fmt.Sprintf("fix-e%d", runs) }
	ts := httptest.NewServer(s.Handler())
	defer func() { ts.Close() }()
	asm, _ := s.assemble("", nil)
	wf := *asm.Workflow
	var entry LibraryEntry
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Workflow: wf}, http.StatusCreated, &entry)
	start := func(state domain.ExecutionState) string {
		t.Helper()
		body, _ := json.Marshal(map[string]string{"workflow": entry.Path})
		if got := post(t, ts.URL+"/api/run", string(body)); got != http.StatusOK {
			t.Fatalf("run = %d", got)
		}
		id := fmt.Sprintf("fix-e%d", runs)
		waitForState(t, log, id, string(state))
		return id
	}

	start(domain.ExecutionPaused)
	a := pendingApproval(t, s, log, 1)
	url := ts.URL + "/api/executions/fix-e1/approvals/" + a.CheckpointID
	if got := post(t, url+"/reject", `{"remember":true}`); got != http.StatusBadRequest {
		t.Fatalf("a rejection that stands = %d, want 400", got)
	}
	if got := post(t, url+"/approve", `{"remember":true}`); got != http.StatusAccepted {
		t.Fatalf("approve = %d, want 202", got)
	}
	waitForState(t, log, "fix-e1", string(domain.ExecutionSucceeded))

	ts.Close()
	s = New(Config{Workspace: s.workspace, Dir: s.dir, Assemble: s.assemble, NewID: s.newID, DefaultCache: engine.CacheOff})
	ts = httptest.NewServer(s.Handler())
	start(domain.ExecutionSucceeded)
	if data, _ := os.ReadFile(filepath.Join(root, "out.txt")); string(data) != "v2" {
		t.Fatalf("out.txt = %q, want the second run's v2", data)
	}

	var copied LibraryEntry
	libraryCall(t, ts, "POST", "/api/workflows/fix/duplicate", nil, http.StatusCreated, &copied)
	if len(copied.Standing) != 0 {
		t.Fatalf("a copy started with approvals nobody gave it: %+v", copied.Standing)
	}
	var got libraryWorkflowResponse
	libraryCall(t, ts, "GET", "/api/workflows/fix", nil, http.StatusOK, &got)
	if st := got.Entry.Standing; len(st) != 1 || st[0].NodeID != "write" || st[0].ExecutionID != "fix-e1" || st[0].Mutation["diff"] != nil {
		t.Fatalf("standing = %+v", st)
	}
	libraryCall(t, ts, "DELETE", "/api/workflows/fix/standing/"+got.Entry.Standing[0].Key, nil, http.StatusOK, &entry)
	if len(entry.Standing) != 0 {
		t.Fatalf("still standing: %+v", entry.Standing)
	}
	paused := start(domain.ExecutionPaused)

	// The approval stays while the step does the same thing. A step that does
	// something else, or that leaves, takes it along.
	keep := func(execID string) {
		t.Helper()
		for _, a := range mustApprovals(t, s, execID) {
			if got := post(t, ts.URL+"/api/executions/"+execID+"/approvals/"+a.CheckpointID+"/approve", `{"remember":true}`); got != http.StatusAccepted {
				t.Fatalf("approve = %d, want 202", got)
			}
		}
		waitForState(t, log, execID, string(domain.ExecutionSucceeded))
	}
	save := func(nodes []domain.Node, edges []domain.Edge) int {
		t.Helper()
		next := wf
		next.Nodes, next.Edges = nodes, edges
		var saved LibraryEntry
		libraryCall(t, ts, "PUT", "/api/workflows/fix", librarySaveRequest{Workflow: next}, http.StatusOK, &saved)
		return len(saved.Standing)
	}
	keep(paused)
	fixer, write := wf.Nodes[0], wf.Nodes[1]
	other := fixer
	other.Worker = "fixer@1.0.1"
	if n := save([]domain.Node{other, write}, wf.Edges); n != 1 {
		t.Fatalf("standing = %d after a change to another step, want 1", n)
	}
	moved := write
	moved.Tool = &domain.ToolCall{ToolName: "filesystem", Input: map[string]any{"op": "write", "path": "other.txt", "content": "${fixer.content}"}}
	if n := save([]domain.Node{fixer, moved}, wf.Edges); n != 0 {
		t.Fatalf("standing = %d after the step writes another file, want 0", n)
	}
	save(wf.Nodes, wf.Edges)
	keep(start(domain.ExecutionPaused))
	if n := save([]domain.Node{fixer}, []domain.Edge{}); n != 0 {
		t.Fatalf("standing = %d after its step left, want 0", n)
	}
}

func mustApprovals(t *testing.T, s *Server, execID string) map[string]Approval {
	t.Helper()
	approvals, err := s.approvals(execID)
	if err != nil {
		t.Fatal(err)
	}
	return approvals
}

// TestOnlyASavedWorkflowKeepsAnApproval: a file outside the library has nowhere
// to keep one, so the choice is not offered and asking for it decides nothing.
func TestOnlyASavedWorkflowKeepsAnApproval(t *testing.T) {
	s, log, _, _ := reviewServer(t)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	post(t, ts.URL+"/api/run", `{"workflow":"fix.yaml"}`)
	a := pendingApproval(t, s, log, 1)
	if a.StandingKey != "" {
		t.Fatalf("approval = %+v, want no standing key", a)
	}
	url := ts.URL + "/api/executions/fix-e1/approvals/" + a.CheckpointID
	if got := post(t, url+"/approve", `{"remember":true}`); got != http.StatusConflict {
		t.Fatalf("approve = %d, want 409", got)
	}
	if got := mustApprovals(t, s, "fix-e1")[a.CheckpointID].Status; got != "pending" {
		t.Fatalf("status = %q, want pending", got)
	}
}
