package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/tool"
	"github.com/thettteus/workflow-execution-engine/sdk"
)

func TestExternalSDKWorkflowRunsWithoutProviderCredentials(t *testing.T) {
	for _, tc := range []struct {
		name    string
		approve bool
	}{
		{name: "paused"},
		{name: "approved", approve: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			workspace := t.TempDir()
			if err := run(context.Background(), workspace, tc.approve); err != nil {
				t.Fatal(err)
			}
			records, err := filepath.Glob(filepath.Join(workspace, "executions", "*", "events.jsonl"))
			if err != nil || len(records) != 1 {
				t.Fatalf("want exactly one recorded execution, got %v, %v", records, err)
			}
			label, err := os.ReadFile(filepath.Join(workspace, "triage-label.txt"))
			if tc.approve {
				if err != nil || string(label) != "bug" {
					t.Fatalf("approved write = %q, %v; want bug", label, err)
				}
			} else if !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("write without approval = %q, %v; want no file", label, err)
			}
		})
	}
}

// The SDK guide's failing example: a tool step whose tool was never registered.
func TestMissingToolFailsBeforeTheRunStarts(t *testing.T) {
	wf, err := buildWorkflow()
	if err != nil {
		t.Fatal(err)
	}
	providers := model.NewRegistry()
	providers.Register("fixture", fixtureProvider{})
	workspace := t.TempDir()
	_, err = wf.Run(context.Background(), sdk.RunOptions{
		Workspace: workspace,
		Providers: providers,
		Tools:     tool.NewRegistry(),
		Inputs:    map[string]string{"issueFile": "issue.txt"},
	})
	want := `node "read-issue" uses tool "filesystem", which is not registered; register it in RunOptions.Tools`
	if err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("error = %v; want it to contain %q", err, want)
	}
	if records, _ := filepath.Glob(filepath.Join(workspace, "executions", "*")); len(records) != 0 {
		t.Fatalf("a refused run recorded %v", records)
	}
}

func TestExportWritesTheSameDefinitions(t *testing.T) {
	dir := t.TempDir()
	if err := export(dir); err != nil {
		t.Fatal(err)
	}
	wf, err := buildWorkflow()
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := serialize.LoadWorkflow(filepath.Join(dir, "workflow.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "issue-classifier.worker.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	var worker domain.Worker
	if err := serialize.UnmarshalYAML(data, &worker); err != nil {
		t.Fatal(err)
	}
	if worker.ID+"@"+worker.Version != loaded.Nodes[1].Worker {
		t.Fatalf("worker file holds %s@%s; the workflow references %s", worker.ID, worker.Version, loaded.Nodes[1].Worker)
	}
	// The Worker's own hash is compared in DX1 step 3: nil and empty lists hash differently today.
	want, err := canonical.Hash(wf.Definition())
	if err != nil {
		t.Fatal(err)
	}
	got, err := canonical.Hash(*loaded)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Errorf("exported workflow hash = %s; want %s", got, want)
	}
}
