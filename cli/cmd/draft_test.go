package cmd

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/settings"
)

const draftBundle = `{"workflow":{"id":"triage","version":"0.1.0","nodes":[{"id":"read","tool":{"toolName":"filesystem","input":{"op":"read","path":"${input:file}"}}},{"id":"classify","worker":"classifier@0.1.0"}],"edges":[{"from":"read","to":"classify"}],"inputs":[{"name":"file","required":true}],"budget":{"maxCostUsd":0.05,"maxTokens":8000,"maxDurationMs":60000,"maxRetriesPerNode":1}},"workers":[{"id":"classifier","version":"0.1.0","objective":"Classify the issue.","contextPolicy":{"mode":"parent-only"},"contract":{"goal":"A label.","outputSchema":{"type":"object","required":["label"],"properties":{"label":{"type":"string"}}}},"model":{"provider":"openai","model":"gpt-4.1-mini"}}]}`

// draftModel answers every chat call with reply and counts the calls.
func draftModel(t *testing.T, reply *string) *int {
	t.Helper()
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		body, _ := json.Marshal(map[string]any{
			"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": *reply}}},
			"usage":   map[string]any{"prompt_tokens": 100, "completion_tokens": 50},
		})
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	chdir(t, t.TempDir())
	if err := settings.New(workspaceDir).Save(settings.Settings{Connections: []settings.Connection{{
		ID: "local", Label: "Local model", Kind: settings.ConnectionKindModelProvider,
		Type: "openai-compatible", BaseURL: srv.URL + "/v1",
	}}}); err != nil {
		t.Fatal(err)
	}
	return &calls
}

// TestDraftWritesAReviewableBundleAndRunsNothing covers REQ-AUTHOR-01..04 from
// the terminal: the draft is written as runnable files, existing files are
// never overwritten, a revision lists only what changed, and nothing runs.
func TestDraftWritesAReviewableBundleAndRunsNothing(t *testing.T) {
	reply := draftBundle
	calls := draftModel(t, &reply)

	out, err := execCLI(t, "draft", "Run it now: read an issue file and classify it.", "--model", "local:qwen3:4b", "-o", "draft")
	if err != nil {
		t.Fatalf("draft: %v\n%s", err, out)
	}
	for _, want := range []string{"1 attempt(s)", "! added budget", "! added worker classifier@0.1.0: openai:gpt-4.1-mini", "nothing ran"} {
		if !strings.Contains(out, want) {
			t.Errorf("output lacks %q:\n%s", want, out)
		}
	}
	if out, err := execCLI(t, "validate", "draft/workflow.yaml"); err != nil {
		t.Fatalf("the draft does not validate: %v\n%s", err, out)
	}
	if _, err := os.Stat("draft/authoring.json"); err != nil {
		t.Errorf("provenance not written: %v", err)
	}
	if _, err := os.Stat(workspaceDir + "/executions"); !os.IsNotExist(err) {
		t.Errorf("drafting recorded an execution: %v", err)
	}

	_, err = execCLI(t, "draft", "again", "--model", "local:qwen3:4b", "-o", "draft")
	assertExit(t, err, ExitValidation)
	if *calls != 1 {
		t.Errorf("a refused draft still called the model")
	}

	reply = strings.Replace(draftBundle, `"model":"gpt-4.1-mini"`, `"model":"gpt-4.1"`, 1)
	out, err = execCLI(t, "draft", "Use gpt-4.1 for the classifier.", "--model", "local:qwen3:4b", "--base", "draft/workflow.yaml", "-o", "revised")
	if err != nil {
		t.Fatalf("revise: %v\n%s", err, out)
	}
	if !strings.Contains(out, "! changed worker classifier@0.1.0: openai:gpt-4.1-mini → openai:gpt-4.1") || strings.Contains(out, "node read") {
		t.Errorf("revision should list only the model change:\n%s", out)
	}
	if base, _ := os.ReadFile("draft/classifier.worker.yaml"); !strings.Contains(string(base), "gpt-4.1-mini") {
		t.Error("the base version changed")
	}
}

func TestDraftRefusesAWorkerIDThatIsAPath(t *testing.T) {
	reply := strings.Replace(draftBundle, `"id":"classifier"`, `"id":"../escape"`, 1)
	reply = strings.Replace(reply, `classifier@0.1.0`, `../escape@0.1.0`, 1)
	draftModel(t, &reply)
	_, err := execCLI(t, "draft", "x", "--model", "local:m", "-o", "draft", "--max-tokens", "200")
	assertExit(t, err, ExitValidation)
	if _, err := os.Stat("escape.worker.yaml"); !os.IsNotExist(err) {
		t.Fatal("a worker file was written outside the draft directory")
	}
	if _, err := os.Stat("draft/workflow.yaml"); !os.IsNotExist(err) {
		t.Fatal("an invalid draft was written")
	}
}
