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
	"github.com/thettteus/workflow-execution-engine/core/replay"
	"github.com/thettteus/workflow-execution-engine/core/store"
	"github.com/thettteus/workflow-execution-engine/core/tool"
	"github.com/thettteus/workflow-execution-engine/core/tool/filesystem"
)

func chain(ids ...string) *domain.Workflow {
	wf := &domain.Workflow{ID: "chain", Version: "1.0.0", Inputs: []domain.InputDecl{{Name: "topic"}}}
	for i, id := range ids {
		wf.Nodes = append(wf.Nodes, node(id))
		if i > 0 {
			wf.Edges = append(wf.Edges, domain.Edge{From: ids[i-1], To: id})
		}
	}
	return wf
}

func workers(objective string) map[string]domain.Worker {
	return map[string]domain.Worker{"w@1.0.0": {ID: "w", Version: "1.0.0", Objective: objective, Model: domain.ModelConfig{Provider: "p", Model: "m"}}}
}

// A step test runs exactly one step and records where the other outputs came
// from (REQ-CTRL-10, ADR 0022).
func TestStepTestRunsOneStep(t *testing.T) {
	stub := newStub()
	stub.fatal["C"] = true
	base := t.TempDir()
	log, st := eventlog.New(base), store.New(base)
	s := engine.New(stub, st, log, cache.New(base))
	wf := chain("A", "B", "C", "D")
	_, _ = s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "full", Cache: engine.CacheOff, Workers: workers("x"), Inputs: map[string]string{"topic": "bees"}})

	stub.fatal["C"] = false
	// C reads only B when a condition would say no, and what follows it is left out.
	wf.Edges[1].Condition = &domain.Condition{Path: "node", Op: domain.OpEq, Value: "other"}
	narrow, test, inputs, err := s.StepTest(wf, "C", "full", workers("x"))
	if err != nil {
		t.Fatal(err)
	}
	opts := engine.RunOptions{ExecutionID: "test", Cache: engine.CacheOff, Workers: workers("x"), Inputs: inputs, StepTest: test}
	res, err := s.Run(context.Background(), narrow, opts)
	if err != nil || res.State != domain.ExecutionSucceeded {
		t.Fatalf("state = %v, err = %v", res.State, err)
	}
	for id, want := range map[string]int{"A": 1, "B": 1, "C": 2, "D": 0} {
		if got := stub.startCount(id); got != want {
			t.Errorf("%s ran %d times, want %d", id, got, want)
		}
	}
	if stub.inputCount("C") != 1 || stub.wfInputsSeen()["topic"] != "bees" {
		t.Errorf("C read %d outputs and inputs %v", stub.inputCount("C"), stub.wfInputsSeen())
	}

	tl, err := replay.NewAuditor(log, st).Audit("test")
	if err != nil {
		t.Fatal(err)
	}
	if tl.Nodes["B"].State != engine.StateSucceeded || !strings.Contains(string(tl.Nodes["B"].Content), `"B"`) || len(tl.Nodes) != 3 {
		t.Errorf("record = %+v", tl.Nodes)
	}
	var snap engine.Snapshot
	if err := log.ReadSnapshot("test", &snap); err != nil || snap.StepTest == nil || snap.StepTest.Source != "full" || snap.StepTest.Step != "C" {
		t.Errorf("snapshot = %+v, err = %v", snap.StepTest, err)
	}

	// Neither a repeat nor a retry runs the steps before it.
	if _, err := replay.NewReexecuter(log, s).Reexecute(context.Background(), "test", "again"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ResumeFrom(context.Background(), "test", "A"); err == nil {
		t.Error("a retry from a step the test did not run started")
	}
	if _, err := s.ResumeFrom(context.Background(), "test", "C"); err != nil {
		t.Fatal(err)
	}
	if stub.startCount("A") != 1 || stub.startCount("B") != 1 || stub.startCount("C") != 4 {
		t.Errorf("starts: A %d, B %d, C %d", stub.startCount("A"), stub.startCount("B"), stub.startCount("C"))
	}
}

func TestStepTestRefusesOutputsThatNoLongerFit(t *testing.T) {
	stub := newStub()
	stub.fatal["B"] = true
	s, _ := newScheduler(t, stub)
	wf := chain("A", "B", "C")
	_, _ = s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "full", Workers: workers("x")})

	fallback := chain("A", "B")
	fallback.Nodes[0].OnFailure = &domain.FailurePolicy{Mode: domain.FailFallback, FallbackNode: "F"}
	fallback.Nodes = append(fallback.Nodes, node("F"))
	added := chain("A", "N", "B")
	for name, c := range map[string]struct {
		wf           *domain.Workflow
		step, source string
		workers      map[string]domain.Worker
		want         string // "" when it is allowed
	}{
		"the step before it finished":      {wf, "B", "full", workers("x"), ""},
		"the first step, never run":        {wf, "A", "", workers("x"), ""},
		"the step before it changed":       {wf, "B", "full", workers("y"), "changed"},
		"the step before it is new":        {added, "B", "full", workers("x"), "changed"},
		"the step before it failed":        {wf, "C", "full", workers("x"), "did not finish"},
		"no run":                           {wf, "B", "", workers("x"), "run the workflow once"},
		"no such step":                     {wf, "Z", "full", workers("x"), "no step"},
		"a step that runs after a failure": {fallback, "F", "", workers("x"), "only when the step"},
	} {
		_, _, _, err := s.StepTest(c.wf, c.step, c.source, c.workers)
		if c.want == "" && err != nil || c.want != "" && (err == nil || !strings.Contains(err.Error(), c.want)) {
			t.Errorf("%s: err = %v, want %q", name, err, c.want)
		}
	}
}

// Only the model of the step before it changed: its recorded output is still
// something the workflow produced.
func TestStepTestAllowsAnotherModelBefore(t *testing.T) {
	s, _ := newScheduler(t, newStub())
	wf := chain("A", "B")
	if _, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "full", Workers: workers("x")}); err != nil {
		t.Fatal(err)
	}
	now := workers("x")
	w := now["w@1.0.0"]
	w.Model.Model, w.Version = "other", "1.0.1"
	wf.Nodes[0].Worker = "w@1.0.1"
	if _, _, _, err := s.StepTest(wf, "B", "full", map[string]domain.Worker{"w@1.0.1": w}); err != nil {
		t.Fatal(err)
	}
}

// A test asks before it writes, and goes on after the approval without the step
// before it.
func TestStepTestKeepsApprovals(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "workspace")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "in.txt"), []byte("one"), 0o644); err != nil {
		t.Fatal(err)
	}
	tools := tool.NewRegistry()
	tools.Register(filesystem.New(root))
	log := eventlog.New(base)
	s := engine.New(engine.NewToolExecutor(tools), store.New(base), log, cache.New(base))
	wf := writeWorkflow()
	wf.Nodes = append(wf.Nodes, domain.Node{ID: "read", Tool: &domain.ToolCall{ToolName: "filesystem", Input: map[string]any{"op": "read", "path": "in.txt"}}})
	wf.Edges = []domain.Edge{{From: "read", To: "write"}}
	if _, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "full"}); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("full run: %v", err)
	}

	narrow, test, _, err := s.StepTest(wf, "write", "full", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Run(context.Background(), narrow, engine.RunOptions{ExecutionID: "test", StepTest: test}); !errors.Is(err, engine.ErrApprovalRequired) {
		t.Fatalf("test: err = %v, want an approval", err)
	}
	approvals, err := engine.Approvals(log, "test")
	if err != nil || len(approvals) != 1 {
		t.Fatalf("approvals = %v, err = %v", approvals, err)
	}
	for id := range approvals {
		if err := log.Append("test", domain.Event{Type: domain.ApprovalGranted, ExecutionID: "test", NodeID: "write", Timestamp: time.Now().UTC(), Payload: map[string]any{"checkpointId": id, "tool": "filesystem", "status": "granted"}}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.Resume(context.Background(), "test"); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(filepath.Join(root, "out.txt")); string(data) != "approved" {
		t.Errorf("out.txt = %q", data)
	}
	events, _ := log.ReadAll("test")
	for _, ev := range events {
		if ev.NodeID == "read" {
			t.Errorf("the step before it ran: %s", ev.Type)
		}
	}
}
