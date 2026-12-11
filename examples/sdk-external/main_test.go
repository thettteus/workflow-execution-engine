package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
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
