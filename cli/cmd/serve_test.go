package cmd

import (
	"encoding/json"
	"errors"
	"io"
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

// TestServeRefusesARunWithoutItsModels is REQ-MODEL-09 and REQ-TOOL-12 through
// the real serve wiring: a step without a model, or a search model that does not
// answer, is said before the run starts, and nothing is recorded.
func TestServeRefusesARunWithoutItsModels(t *testing.T) {
	local, calls := startLocalModel(t)
	setupLocalModelRun(t, local.URL+"/v1")
	dir, _ := os.Getwd()
	workspace := filepath.Join(dir, workspaceDir)
	files := map[string]string{
		"writer.worker.yaml": strings.Replace(localWorker, "model:\n  provider: local\n  model: tiny-local-model\n", "", 1),
		"search.yaml": `id: search
version: 1.0.0
inputs:
  - name: embedding
nodes:
  - id: find
    tool:
      toolName: filesystem
      input: {op: search, path: ., query: "refund", embedding: "${input:embedding}"}
edges: []
budget: {maxCostUsd: 1, maxTokens: 1000, maxDurationMs: 30000, maxRetriesPerNode: 0}
`,
		"guide.md": "# Refunds\n\nA refund takes five days.\n",
	}
	for name, text := range files {
		if err := os.WriteFile(name, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	srv := server.New(server.Config{
		Workspace: workspace, Assemble: runAssembler(dir, workspace), NewID: runner.NewExecutionID, Dir: dir,
	})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	post := func(body string) (int, string) {
		resp, err := http.Post(ts.URL+"/api/run", "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		said, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(said)
	}

	if code, said := post(`{"workflow":"wf.yaml"}`); code != http.StatusBadRequest || !strings.Contains(said, "choose a model for this run: write") {
		t.Errorf("no model: %d %s", code, said)
	}
	if code, said := post(`{"workflow":"search.yaml","inputs":{"embedding":"nowhere:some-model"}}`); code != http.StatusBadRequest || !strings.Contains(said, "nowhere:some-model") {
		t.Errorf("an unknown search model: %d %s", code, said)
	}
	if kept, _ := filepath.Glob(filepath.Join(workspace, "executions", "*")); len(kept) != 0 || len(calls()) != 0 {
		t.Errorf("a refused run left %v and called %v", kept, calls())
	}

	code, said := post(`{"workflow":"wf.yaml","model":{"provider":"local","model":"qwen3:4b","keepStepModels":true}}`)
	if code != http.StatusOK {
		t.Fatalf("run status %d: %s", code, said)
	}
	var started struct{ ExecutionID string }
	_ = json.Unmarshal([]byte(said), &started)
	waitSucceeded(t, eventlog.New(workspace), started.ExecutionID)
	resp, err := http.Get(ts.URL + "/api/executions/" + started.ExecutionID + "/command")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if command, _ := io.ReadAll(resp.Body); !strings.Contains(string(command), "--model local:qwen3:4b --keep-step-models") {
		t.Errorf("the command does not keep the choice: %s", command)
	}
	if code, said = post(`{"workflow":"search.yaml"}`); code != http.StatusOK {
		t.Fatalf("a search by words needs no model: %d %s", code, said)
	}
	_ = json.Unmarshal([]byte(said), &started)
	waitSucceeded(t, eventlog.New(workspace), started.ExecutionID)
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

// TestSettingsReachTheNextRunAndResume is REQ-CTRL-11 through the real serve
// wiring: a folder, a cache mode, a cost limit and a connection changed in
// Settings count for a run that is resumed or run again, with no restart, while
// the workflow and its inputs stay the ones the run recorded.
func TestSettingsReachTheNextRunAndResume(t *testing.T) {
	dir, first, second := t.TempDir(), t.TempDir(), t.TempDir()
	workspace := filepath.Join(dir, ".workflow")
	// What a step waits for is only in the second folder.
	writeFile(t, filepath.Join(first, "a.txt"), "first")
	writeFile(t, filepath.Join(second, "a.txt"), "second")
	writeFile(t, filepath.Join(second, "b.txt"), "second")
	writeFile(t, filepath.Join(dir, "wee.yaml"), "workspaceRoot: ${WEE_WORKSPACE_ROOT:-.}\n")
	writeFile(t, filepath.Join(dir, "read.yaml"), `id: read-two
version: 1.0.0
inputs:
  - name: file
    required: true
nodes:
  - id: a
    tool: {toolName: filesystem, input: {op: read, path: a.txt}}
  - id: b
    tool: {toolName: filesystem, input: {op: read, path: "${input:file}"}}
edges: [{from: a, to: b}]
budget: {maxCostUsd: 0, maxTokens: 0, maxDurationMs: 30000, maxRetriesPerNode: 0}
`)
	store := settings.New(workspace)
	save := func(root, cache string, limit float64) {
		t.Helper()
		if err := store.Save(settings.Settings{WorkspaceRoot: root, CacheMode: cache, DefaultBudgetUSD: limit}); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("WEE_WORKSPACE_ROOT", dir) // what the server started with
	srv := server.New(server.Config{Workspace: workspace, Assemble: runAssembler(dir, workspace), NewID: runner.NewExecutionID, Dir: dir})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	log := eventlog.New(workspace)
	post := func(path, body string) string {
		t.Helper()
		resp, err := http.Post(ts.URL+path, "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out struct {
			ExecutionID string `json:"executionId"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		if resp.StatusCode != http.StatusOK || out.ExecutionID == "" {
			t.Fatalf("%s: status %d", path, resp.StatusCode)
		}
		return out.ExecutionID
	}
	command := func(id string) string {
		t.Helper()
		resp, err := http.Get(ts.URL + "/api/executions/" + id + "/command")
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out struct {
			Command string `json:"command"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return out.Command
	}

	save(first, "off", 1)
	id := post("/api/run", `{"workflow":"read.yaml","inputs":{"file":"b.txt"}}`)
	waitFinished(t, log, id, 1, "failed")

	save(second, "on", 2)
	post("/api/executions/"+id+"/retry", "")
	waitFinished(t, log, id, 2, "succeeded")
	if got := command(id); !strings.Contains(got, "--budget 2") || strings.Contains(got, "--cache") {
		t.Errorf("the resumed run still records the old settings: %s", got)
	}

	save(second, "off", 3)
	again := post("/api/executions/"+id+"/reexecute", "")
	waitFinished(t, log, again, 1, "succeeded")
	if got := command(again); !strings.Contains(got, "--budget 3") || !strings.Contains(got, "--cache off") {
		t.Errorf("the run started again records the old settings: %s", got)
	}

	// What the person asked for in one run is not a setting.
	own := post("/api/run", `{"workflow":"read.yaml","inputs":{"file":"c.txt"},"budgetUsd":0.5,"cache":"off"}`)
	waitFinished(t, log, own, 1, "failed")
	writeFile(t, filepath.Join(second, "c.txt"), "second")
	save(second, "on", 9)
	post("/api/executions/"+own+"/retry", "")
	waitFinished(t, log, own, 2, "succeeded")
	if got := command(own); !strings.Contains(got, "--budget 0.5") || !strings.Contains(got, "--cache off") {
		t.Errorf("resume dropped what the run asked for: %s", got)
	}
}

func waitFinished(t *testing.T, log *eventlog.Log, id string, times int, want string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		events, _ := log.ReadAll(id)
		seen, state := 0, ""
		var last domain.Event
		for _, ev := range events {
			if ev.Type == domain.ExecutionFinished {
				seen++
				state, _ = ev.Payload["state"].(string)
			}
			if ev.Type == domain.Failure {
				last = ev
			}
		}
		if seen == times {
			if state != want {
				t.Fatalf("%s finished %q, want %q (%v)", id, state, want, last.Payload)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%s finished %d times, want %d", id, seen, times)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
