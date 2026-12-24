package cmd

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/cli/internal/runner"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/server"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

func TestServeCommandRegistered(t *testing.T) {
	root := newRootCmd()
	for _, c := range root.Commands() {
		if c.Name() == "serve" {
			return
		}
	}
	t.Fatal("serve command is not registered on root")
}

// TestServeRunsWorkflowInBackground drives the real serve wiring end to end: the
// runAssembler `wee serve` injects resolves a tool-only workflow (no API key
// needed), and POST /api/run returns an id immediately while the run completes
// in the background, writing the terminal ExecutionFinished the live stream
// tails (REQ-CTRL-03).
func TestServeRunsWorkflowInBackground(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "check.yaml"), `id: build-check
version: 1.0.0
nodes:
  - id: check
    tool:
      toolName: terminal
      input:
        command: echo
        args: ["ok"]
edges: []
budget: {maxCostUsd: 0, maxTokens: 0, maxDurationMs: 30000, maxRetriesPerNode: 1}
`)
	writeFile(t, filepath.Join(dir, "wee.yaml"), "terminal:\n  allow: [\"echo\"]\n  timeoutMs: 5000\n")

	workspace := filepath.Join(dir, ".workflow")
	srv := server.New(server.Config{
		Workspace:    workspace,
		Assemble:     runAssembler(dir, workspace),
		NewID:        runner.NewExecutionID,
		DefaultCache: engine.CacheOff,
		Dir:          dir,
	})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	resp, err := http.Post(ts.URL+"/api/run", "application/json", strings.NewReader(`{"workflow":"check.yaml","allowMutationsWithoutApproval":true}`))
	if err != nil {
		t.Fatalf("post run: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	var out struct {
		ExecutionID string `json:"executionId"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil || out.ExecutionID == "" {
		t.Fatalf("decode run response: %v (id=%q)", err, out.ExecutionID)
	}

	// The run is asynchronous; poll the log (as the WebSocket handler does) for
	// the terminal event and assert it succeeded.
	log := eventlog.New(workspace)
	deadline := time.Now().Add(3 * time.Second)
	for {
		events, err := log.ReadAll(out.ExecutionID)
		if err == nil && len(events) > 0 && events[len(events)-1].Type == domain.ExecutionFinished {
			if st, _ := events[len(events)-1].Payload["state"].(string); st != string(domain.ExecutionSucceeded) {
				t.Fatalf("run finished in state %q, want succeeded", st)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("run did not finish; last events: %+v", events)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestRunAssemblerRejectsMissingWorkflow(t *testing.T) {
	dir := t.TempDir()
	if _, err := runAssembler(dir, filepath.Join(dir, ".workflow"))("does-not-exist.yaml", nil); err == nil {
		t.Fatal("expected an error for a missing workflow file")
	}
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func waitSucceeded(t *testing.T, log *eventlog.Log, id string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		events, _ := log.ReadAll(id)
		if n := len(events); n > 0 && events[n-1].Type == domain.ExecutionFinished {
			if st, _ := events[n-1].Payload["state"].(string); st != "succeeded" {
				t.Fatalf("%s finished %q", id, st)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%s did not finish", id)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// TestServeRecordsTheRunModelAndReappliesIt is REQ-MODEL-07 through the real
// serve wiring: a run that names a model calls it, a re-run assembled from the
// recorded run parameters calls it again, and an unknown provider is refused
// before the run starts.
func TestServeRecordsTheRunModelAndReappliesIt(t *testing.T) {
	local, calls := startLocalModel(t)
	setupLocalModelRun(t, local.URL+"/v1") // chdirs into a temp dir with the workflow
	dir, _ := os.Getwd()
	workspace := filepath.Join(dir, workspaceDir)
	srv := server.New(server.Config{
		Workspace: workspace, Assemble: runAssembler(dir, workspace), NewID: runner.NewExecutionID,
		DefaultCache: engine.CacheOff, Dir: dir,
	})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	log := eventlog.New(workspace)

	post := func(path, body string) (int, string) {
		resp, err := http.Post(ts.URL+path, "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out struct {
			ExecutionID string `json:"executionId"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out.ExecutionID
	}
	code, id := post("/api/run", `{"workflow":"wf.yaml","model":{"provider":" local ","model":"qwen3:4b"}}`)
	if code != http.StatusOK {
		t.Fatalf("run status %d", code)
	}
	waitSucceeded(t, log, id)
	code, again := post("/api/executions/"+id+"/reexecute", "")
	if code != http.StatusOK {
		t.Fatalf("re-run status %d", code)
	}
	waitSucceeded(t, log, again)
	if got := calls(); strings.Join(got, ",") != "qwen3:4b,qwen3:4b" {
		t.Fatalf("models called = %v, want qwen3:4b for the run and the re-run", got)
	}

	if code, _ := post("/api/run", `{"workflow":"wf.yaml","model":{"provider":"nowhere","model":"x"}}`); code != http.StatusBadRequest {
		t.Errorf("unknown provider: status %d, want 400", code)
	}
	if got := calls(); len(got) != 2 {
		t.Errorf("an unknown provider still called a model: %v", got)
	}
}

// TestServeCommandRepeatsTheRun is REQ-UI-29: the command the app offers, split
// by a real shell and read by the real flags, runs with the inputs, cost limit,
// cache mode and model of the recorded run.
func TestServeCommandRepeatsTheRun(t *testing.T) {
	setupToolRun(t, strings.Replace(inputWorkflow, "    required: true", "    required: true\n  - name: url", 1))
	dir, _ := os.Getwd()
	workspace := filepath.Join(dir, "it's here")
	if err := settings.New(workspace).Save(settings.Settings{CacheMode: "readonly"}); err != nil {
		t.Fatal(err)
	}
	srv := server.New(server.Config{
		Workspace: workspace, Assemble: runAssembler(dir, workspace), NewID: runner.NewExecutionID, Dir: dir,
	})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	call := func(method, path, body string, want int) map[string]string {
		t.Helper()
		req, _ := http.NewRequest(method, ts.URL+path, strings.NewReader(body))
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want {
			t.Fatalf("%s %s = %d, want %d", method, path, resp.StatusCode, want)
		}
		out := map[string]string{}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return out
	}

	body := `{"workflow":"wf.yaml","budgetUsd":0.25,"allowMutationsWithoutApproval":true,
		"model":{"provider":"openai","model":"some:model"},
		"inputs":{"msg":"it's $HOME, \"ok\"\nline two","url":"https://x.test/?a=1,2&b=\"3\""}}`
	id := call("POST", "/api/run", body, http.StatusOK)["executionId"]
	log := eventlog.New(workspace)
	waitSucceeded(t, log, id)
	command := call("GET", "/api/executions/"+id+"/command", "", http.StatusOK)["command"]
	if prepared := call("POST", "/api/run/command", body, http.StatusOK)["command"]; prepared != command {
		t.Errorf("before the run: %s\nafter the run:  %s", prepared, command)
	}
	call("GET", "/api/executions/unknown/command", "", http.StatusNotFound)

	split, err := exec.Command("sh", "-c", `wee() { printf '%s\0' "$@"; }; `+command).Output()
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Split(strings.TrimSuffix(string(split), "\x00"), "\x00")
	if !strings.Contains(command, "--cache readonly") {
		t.Errorf("command does not keep the cache mode: %s", command)
	}
	out, err := execCLI(t, append(args, "--json")...)
	if err != nil {
		t.Fatalf("%s: %v\n%s", command, err, out)
	}
	var first domain.Event
	if err := json.Unmarshal([]byte(strings.SplitN(out, "\n", 2)[0]), &first); err != nil {
		t.Fatal(err)
	}
	var was, now engine.Snapshot
	if err := errors.Join(log.ReadSnapshot(id, &was), log.ReadSnapshot(first.ExecutionID, &now)); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(was.Inputs, now.Inputs) || was.Budget != now.Budget ||
		was.AllowUnattendedMutations != now.AllowUnattendedMutations {
		t.Errorf("the command ran with\n%+v %+v\nwant\n%+v %+v", now.Inputs, now.Budget, was.Inputs, was.Budget)
	}
	if was.Budget.MaxCostUSD != 0.25 || len(was.Inputs) != 2 {
		t.Errorf("recorded run lost its settings: %+v %+v", was.Budget, was.Inputs)
	}
}
