package sdk_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/tool"
	"github.com/thettteus/workflow-execution-engine/core/tool/terminal"
	"github.com/thettteus/workflow-execution-engine/sdk"
)

// echoWorkflow builds a one-node tool workflow that runs `echo`, so a run can be
// tested end to end with no model call and no API key.
func echoWorkflow(t *testing.T) *sdk.Workflow {
	t.Helper()
	wf, err := sdk.New("demo", "1.0.0").
		Budget(domain.Budget{MaxCostUSD: 1, MaxTokens: 100, MaxDurationMs: 30000, MaxRetriesPerNode: 0}).
		Tool("echo", domain.ToolCall{ToolName: "terminal", Input: map[string]any{"command": "echo", "args": []any{"hi from sdk"}}}).
		Build()
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	return wf
}

func toolRegistry(dir string) *tool.Registry {
	r := tool.NewRegistry()
	r.Register(terminal.New(dir, []string{"echo"}, 30*time.Second, domain.ArtifactTestResult))
	return r
}

// TestRunStreamsEventsAndCompletes is the REQ-SDK-01 Run path plus event
// subscription: a run streams events on Events() and Wait() returns a succeeded
// result.
func TestRunStreamsEventsAndCompletes(t *testing.T) {
	dir := t.TempDir()
	exec, err := echoWorkflow(t).Run(context.Background(), sdk.RunOptions{Workspace: dir, Tools: toolRegistry(dir), AllowMutationsWithoutApproval: true})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}

	var sawFinish bool
	for ev := range exec.Events() {
		if ev.Type == domain.ExecutionFinished {
			sawFinish = true
		}
	}
	if !sawFinish {
		t.Error("expected an ExecutionFinished event on the stream")
	}

	res, err := exec.Wait()
	if err != nil {
		t.Fatalf("Wait: %v", err)
	}
	if res.State != domain.ExecutionSucceeded {
		t.Errorf("state = %s, want succeeded", res.State)
	}
}

// TestArtifactTypedAccess is the REQ-SDK-02 acceptance path: a node's artifact
// decodes into a caller-supplied Go type via generics.
func TestArtifactTypedAccess(t *testing.T) {
	dir := t.TempDir()
	exec, err := echoWorkflow(t).Run(context.Background(), sdk.RunOptions{Workspace: dir, Tools: toolRegistry(dir), AllowMutationsWithoutApproval: true})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if _, err := exec.Wait(); err != nil {
		t.Fatalf("Wait: %v", err)
	}

	type termResult struct {
		Command  string `json:"command"`
		ExitCode int    `json:"exitCode"`
		Passed   bool   `json:"passed"`
		Stdout   string `json:"stdout"`
	}
	got, err := sdk.Artifact[termResult](exec, "echo")
	if err != nil {
		t.Fatalf("Artifact: %v", err)
	}
	if !got.Passed || got.ExitCode != 0 {
		t.Errorf("expected a passing echo, got %+v", got)
	}
	if got.Stdout != "hi from sdk\n" {
		t.Errorf("stdout = %q, want %q", got.Stdout, "hi from sdk\n")
	}
}

// TestArtifactUnknownNodeErrors: asking for a node that isn't in the graph is an
// error, not a zero value.
func TestArtifactUnknownNodeErrors(t *testing.T) {
	dir := t.TempDir()
	exec, err := echoWorkflow(t).Run(context.Background(), sdk.RunOptions{Workspace: dir, Tools: toolRegistry(dir), AllowMutationsWithoutApproval: true})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if _, err := exec.Wait(); err != nil {
		t.Fatalf("Wait: %v", err)
	}
	if _, err := sdk.Artifact[map[string]any](exec, "ghost"); err == nil {
		t.Error("expected an error for an unknown node")
	}
}

// TestRunUsesModelChoice verifies the selected model is called and pinned (REQ-SDK-05).
func TestRunUsesModelChoice(t *testing.T) {
	dir := t.TempDir()
	original := reviewer("reviewer")
	original.Model.Params = map[string]any{"temperature": 0.2}
	wf, err := sdk.New("demo", "1.0.0").Budget(domain.Budget{}).AIStep("review", original).Build()
	if err != nil {
		t.Fatal(err)
	}
	chosen := &sdk.ModelChoice{Provider: "local-test", ID: "test-model:4b"}
	p := &recordingProvider{}
	reg := model.NewRegistry()
	reg.Register(chosen.Provider, p)
	exec, err := wf.Run(context.Background(), sdk.RunOptions{Workspace: dir, Providers: reg, Model: chosen})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := exec.Wait(); err != nil {
		t.Fatal(err)
	}
	if p.params.Model != chosen.ID || p.params.Extra["temperature"] != 0.2 {
		t.Fatalf("called with %+v", p.params)
	}
	var snapshot engine.Snapshot
	if err := eventlog.New(dir).ReadSnapshot(exec.ID, &snapshot); err != nil {
		t.Fatal(err)
	}
	pinned := snapshot.Workers["reviewer@1.0.0"].Model
	if pinned.Provider != chosen.Provider || pinned.Model != chosen.ID {
		t.Fatalf("snapshot pinned %+v", pinned)
	}
}

// TestRunRejectsAnUnregisteredTool: a tool step whose tool is missing from
// RunOptions.Tools fails at Run, before the AI step ahead of it is paid for.
func TestRunRejectsAnUnregisteredTool(t *testing.T) {
	wf, err := sdk.New("demo", "1.0.0").Budget(domain.Budget{}).
		AIStep("review", reviewer("reviewer")).
		Tool("test", domain.ToolCall{ToolName: "terminal", Input: map[string]any{"command": "go"}}).
		Build()
	if err != nil {
		t.Fatal(err)
	}
	p := &recordingProvider{}
	reg := model.NewRegistry()
	reg.Register("openai", p)
	_, err = wf.Run(context.Background(), sdk.RunOptions{Workspace: t.TempDir(), Providers: reg})
	if err == nil || !strings.Contains(err.Error(), `node "test" uses tool "terminal"`) || !strings.Contains(err.Error(), "RunOptions.Tools") {
		t.Fatalf("Run err = %v, want the unregistered-tool error", err)
	}
	if p.params.Model != "" {
		t.Fatal("the AI step ran before the missing tool was reported")
	}
}

type recordingProvider struct {
	params model.Params
}

func (p *recordingProvider) Complete(_ context.Context, _ []model.Message, params model.Params) (model.Response, error) {
	p.params = params
	return model.Response{Content: `{}`, InputTokens: 10, OutputTokens: 1}, nil
}
