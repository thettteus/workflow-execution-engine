// Command sdk-external is a deliberately separate Go module that consumes WEE
// through its public SDK surface. It uses a fixture provider so the example is
// deterministic and never needs a model key or paid call.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/tool"
	"github.com/thettteus/workflow-execution-engine/core/tool/filesystem"
	"github.com/thettteus/workflow-execution-engine/sdk"
)

const fixtureIssue = "Export fails when the report has no rows."

type fixtureProvider struct{}

func (fixtureProvider) Complete(_ context.Context, messages []model.Message, _ model.Params) (model.Response, error) {
	for _, message := range messages {
		if strings.Contains(message.Content, fixtureIssue) {
			return model.Response{Content: `{"label":"bug"}`, InputTokens: 5, OutputTokens: 3}, nil
		}
	}
	return model.Response{}, &model.FatalError{Err: errors.New("fixture issue did not reach the AI step")}
}

func classifier() domain.Worker {
	return domain.Worker{
		ID:          "issue-classifier",
		Version:     "0.1.0",
		Objective:   "Classify the issue in the preceding step's output.",
		Constraints: []string{"Return exactly one label."},
		Contract: domain.Contract{
			Goal:       "Return the issue classification.",
			MaxRetries: 1,
			OutputSchema: map[string]any{
				"type":                 "object",
				"additionalProperties": false,
				"required":             []any{"label"},
				"properties": map[string]any{
					"label": map[string]any{"type": "string", "enum": []any{"bug", "feature", "docs", "other"}},
				},
			},
		},
		Model: domain.ModelConfig{Provider: "fixture", Model: "issue-classifier-fixture"},
	}
}

func buildWorkflow() (*sdk.Workflow, error) {
	return sdk.New("external-issue-triage", "0.1.0").
		Budget(domain.Budget{MaxCostUSD: 0.01, MaxTokens: 100, MaxDurationMs: 30_000, MaxRetriesPerNode: 1}).
		Input(domain.InputDecl{Name: "issueFile", Required: true}).
		Tool("read-issue", domain.ToolCall{ToolName: "filesystem", Input: map[string]any{
			"op": "read", "path": "${input:issueFile}",
		}}).
		AIStep("classify", classifier()).
		Tool("save-label", domain.ToolCall{ToolName: "filesystem", Input: map[string]any{
			"op": "write", "path": "triage-label.txt", "content": "${classify.label}",
		}}).
		Build()
}

func run(ctx context.Context, workspace string, approve bool) error {
	wf, err := buildWorkflow()
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(workspace, "issue.txt"), []byte(fixtureIssue), 0o600); err != nil {
		return err
	}

	providers := model.NewRegistry()
	providers.Register("fixture", fixtureProvider{})
	tools := tool.NewRegistry()
	tools.Register(filesystem.New(workspace))
	execution, err := wf.Run(ctx, sdk.RunOptions{
		Workspace: workspace,
		Providers: providers,
		Tools:     tools,
		Inputs:    map[string]string{"issueFile": "issue.txt"},
	})
	if err != nil {
		return err
	}
	fmt.Printf("workspace: %s\nexecution: %s\n", workspace, execution.ID)
	for event := range execution.Events() {
		fmt.Printf("%s %s\n", event.Type, event.NodeID)
	}
	if _, err := execution.Wait(); !errors.Is(err, engine.ErrApprovalRequired) {
		return fmt.Errorf("expected a pause before writing the label, got %v", err)
	}
	classification, err := sdk.Artifact[struct {
		Label string `json:"label"`
	}](execution, "classify")
	if err != nil {
		return err
	}
	fmt.Printf("classification: %s\n", classification.Label)
	approvals, err := execution.PendingApprovals()
	if err != nil {
		return err
	}
	if len(approvals) != 1 || approvals[0].NodeID != "save-label" {
		return fmt.Errorf("expected one approval for save-label, got %v", approvals)
	}
	checkpoint := approvals[0]
	fmt.Printf("approval required: %s (%s)\n", checkpoint.NodeID, checkpoint.Tool)
	if !approve {
		return nil
	}
	resumed, err := execution.Approve(ctx, checkpoint.CheckpointID)
	if err != nil {
		return err
	}
	result, err := resumed.Wait()
	if err != nil {
		return err
	}
	fmt.Printf("%s: %s\n", result.State, filepath.Join(workspace, "triage-label.txt"))
	return nil
}

// export writes the same workflow as YAML files that `wee run` and the Editor's
// Import accept: the AI step's definition goes in its own Worker file, which
// `wee run` finds next to the workflow.
func export(dir string) error {
	wf, err := buildWorkflow()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	for name, v := range map[string]any{
		"workflow.yaml":                wf.Definition(),
		"issue-classifier.worker.yaml": classifier(),
	} {
		data, err := serialize.MarshalYAML(v)
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
			return err
		}
	}
	return os.WriteFile(filepath.Join(dir, "issue.txt"), []byte(fixtureIssue), 0o644)
}

func main() {
	approve := flag.Bool("approve", false, "approve the label write in this demo's temporary workspace")
	exportDir := flag.String("export", "", "write the workflow as YAML files to this directory instead of running it")
	flag.Parse()
	if *exportDir != "" {
		if err := export(*exportDir); err != nil {
			log.Fatal(err)
		}
		fmt.Printf("wrote workflow.yaml, issue-classifier.worker.yaml, and issue.txt to %s\n", *exportDir)
		return
	}
	workspace, err := os.MkdirTemp("", "wee-sdk-external-")
	if err != nil {
		log.Fatal(err)
	}
	if err := run(context.Background(), workspace, *approve); err != nil {
		log.Fatal(err)
	}
}
