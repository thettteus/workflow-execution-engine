package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

// A step of a saved workflow runs alone, says first what it will use, and stays
// out of the list the metrics read (REQ-CTRL-10, REQ-UI-43).
func TestAStepRunsAlone(t *testing.T) {
	ws := t.TempDir()
	exec := &countingExec{starts: map[string]int{}, failFirst: map[string]bool{}}
	wf := libraryWorkflow("1.0.0")
	wf.Nodes = append(wf.Nodes, domain.Node{ID: "publish", Worker: "publisher@1.0.0"})
	wf.Edges = []domain.Edge{{From: "review", To: "publish"}}
	var n atomic.Int64
	s := New(Config{
		Workspace: ws, Dir: t.TempDir(), Assemble: sharedAssembler(ws, exec, &wf), DefaultCache: engine.CacheOff,
		NewID: func(string) string { return fmt.Sprintf("demo-%d", n.Add(1)) },
	})
	if err := s.settings.Save(settings.Settings{DefaultBudgetUSD: 2}); err != nil {
		t.Fatal(err)
	}
	log := eventlog.New(ws)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	var saved LibraryEntry
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Name: "Demo", Workflow: wf}, http.StatusCreated, &saved)
	path := "/api/workflows/" + saved.ID + "/steps/publish/test"

	libraryCall(t, ts, "GET", path, nil, http.StatusConflict, nil) // no run yet
	libraryCall(t, ts, "POST", path, nil, http.StatusConflict, nil)
	var run runResponse
	libraryCall(t, ts, "POST", "/api/run", runRequest{Workflow: saved.Path}, http.StatusOK, &run)
	waitForState(t, log, run.ExecutionID, "succeeded")

	var plan StepTestPlan
	libraryCall(t, ts, "GET", path, nil, http.StatusOK, &plan)
	if plan.Source != run.ExecutionID || plan.StartedAt == "" || plan.MaxCostUSD != 2 {
		t.Fatalf("plan = %+v", plan)
	}
	if exec.count("publish") != 1 {
		t.Fatal("asking what a test will use ran the step")
	}
	var test runResponse
	for range mostRuns { // as many as would hide the run they come from
		libraryCall(t, ts, "POST", path, nil, http.StatusOK, &test)
		waitForState(t, log, test.ExecutionID, "succeeded")
	}
	if exec.count("review") != 1 || exec.count("publish") != 1+mostRuns {
		t.Errorf("review ran %d times, publish %d", exec.count("review"), exec.count("publish"))
	}
	// A test is not the source of the next one.
	libraryCall(t, ts, "GET", path, nil, http.StatusOK, &plan)
	if plan.Source != run.ExecutionID {
		t.Errorf("source = %s", plan.Source)
	}

	var list []ExecutionSummary
	libraryCall(t, ts, "GET", "/api/executions", nil, http.StatusOK, &list)
	if len(list) != 1 || list[0].ID != run.ExecutionID {
		t.Errorf("list = %+v", list)
	}
	text, err := s.look(&saved)(context.Background(), author.Look{Open: author.LookRuns})
	if err != nil || !strings.Contains(text, "a test of the step publish alone") {
		t.Errorf("the assistant reads %q, err = %v", text, err)
	}
	if sources, err := eval.Sources(ws); err != nil || len(sources) != 0 {
		t.Errorf("sources = %+v, err = %v", sources, err)
	}
}
