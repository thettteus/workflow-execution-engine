// Command sdk-external is a deliberately separate Go module that consumes WEE
// through its public SDK surface. It uses a fixture provider so the example is
// deterministic and never needs a model key or paid call.
package main

import (
	"context"
	"fmt"
	"log"
	"os"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/sdk"
)

type fixtureProvider struct{}

func (fixtureProvider) Complete(context.Context, []model.Message, model.Params) (model.Response, error) {
	return model.Response{
		Content:      `{"label":"bug"}`,
		InputTokens:  5,
		OutputTokens: 3,
	}, nil
}

func classifier() domain.Worker {
	return domain.Worker{
		ID:          "issue-classifier",
		Version:     "0.1.0",
		Objective:   "Classify a GitHub issue.",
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
		Worker("classify", classifier()).
		Build()
}

func run() error {
	wf, err := buildWorkflow()
	if err != nil {
		return err
	}

	workspace, err := os.MkdirTemp("", "wee-sdk-external-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(workspace)

	providers := model.NewRegistry()
	providers.Register("fixture", fixtureProvider{})
	execution, err := wf.Run(context.Background(), sdk.RunOptions{
		Workspace: workspace,
		Providers: providers,
	})
	if err != nil {
		return err
	}
	result, err := execution.Wait()
	if err != nil {
		return err
	}
	fmt.Printf("%s: %s (%d tokens)\n", result.State, execution.ID, result.SpentTokens)
	return nil
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
