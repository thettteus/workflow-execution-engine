package cmd

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDatasetExportFromTheTerminal(t *testing.T) {
	srv, _ := startLocalModel(t)
	wf := setupLocalModelRun(t, srv.URL+"/v1")
	if out, err := execCLI(t, "run", wf, "--json"); err != nil {
		t.Fatalf("record a run: %v\n%s", err, out)
	}

	path := filepath.Join(t.TempDir(), "dataset.jsonl")
	if out, err := execCLI(t, "dataset", "export", "writer@1.0.0", "--output", path); err != nil {
		t.Fatalf("dataset export: %v\n%s", err, out)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	if len(lines) != 1 {
		t.Fatalf("dataset rows = %d, want 1: %s", len(lines), b)
	}
	var row map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &row); err != nil {
		t.Fatal(err)
	}
	if row["source"] != "production" || row["worker"] != "writer@1.0.0" {
		t.Fatalf("row = %v", row)
	}
}
