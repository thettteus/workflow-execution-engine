package main

import (
	"context"
	"os"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/sdk"
)

func TestExternalSDKWorkflowRunsWithoutProviderCredentials(t *testing.T) {
	wf, err := buildWorkflow()
	if err != nil {
		t.Fatal(err)
	}
	workspace := t.TempDir()
	providers := model.NewRegistry()
	providers.Register("fixture", fixtureProvider{})

	execution, err := wf.Run(context.Background(), sdk.RunOptions{
		Workspace: workspace,
		Providers: providers,
	})
	if err != nil {
		t.Fatal(err)
	}
	result, err := execution.Wait()
	if err != nil {
		t.Fatal(err)
	}
	if result.State != "succeeded" {
		t.Fatalf("state = %q, want succeeded", result.State)
	}
	if _, err := os.Stat(workspace + "/executions/" + execution.ID + "/events.jsonl"); err != nil {
		t.Fatalf("execution event log was not persisted: %v", err)
	}
}
