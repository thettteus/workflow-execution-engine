package cmd

import (
	"bytes"
	"encoding/json"
	"fmt"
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

// REQ-DATA-09: create, review, freeze, list, and export a frozen split from the terminal.
func TestDatasetReviewFreezeExportFromTheTerminal(t *testing.T) {
	srv, _ := startLocalModel(t)
	wf := setupLocalModelRun(t, srv.URL+"/v1")
	if out, err := execCLI(t, "run", wf, "--json"); err != nil {
		t.Fatalf("record a run: %v\n%s", err, out)
	}
	if out, err := execCLI(t, "dataset", "create", "drafts", "--worker", "writer@1.0.0"); err != nil {
		t.Fatalf("create: %v\n%s", err, out)
	}
	out, err := execCLI(t, "dataset", "examples", "drafts")
	if err != nil || !strings.Contains(out, "unreviewed") {
		t.Fatalf("examples: %v\n%s", err, out)
	}
	exampleID := strings.Fields(out)[0]
	if out, err := execCLI(t, "dataset", "review", "drafts", exampleID, "reject"); err == nil {
		t.Fatalf("reject without a reason was accepted: %s", out)
	}
	if out, err := execCLI(t, "dataset", "review", "drafts", exampleID, "approve"); err != nil {
		t.Fatalf("review: %v\n%s", err, out)
	}
	if out, err := execCLI(t, "dataset", "freeze", "drafts"); err != nil || !strings.Contains(out, "drafts@v1") || !strings.Contains(out, "train=1") {
		t.Fatalf("freeze: %v\n%s", err, out)
	}
	if out, err := execCLI(t, "dataset", "versions", "drafts"); err != nil || !strings.Contains(out, "drafts@v1") {
		t.Fatalf("versions: %v\n%s", err, out)
	}
	// REQ-DATA-08: evaluate the frozen train split and carry its lineage into the labeled report.
	source := strings.SplitN(strings.Fields(out)[3], "/", 2)
	annotations := filepath.Join(t.TempDir(), "annotations.json")
	if err := os.WriteFile(annotations, []byte(fmt.Sprintf(`[{"executionId":%q,"node":%q,"group":"g","cohort":"test","expected":"A","source":"human","reason":"checked"}]`, source[0], source[1])), 0o644); err != nil {
		t.Fatal(err)
	}
	labeled := filepath.Join(t.TempDir(), "labeled.json")
	out, err = execCLI(t, "eval", "writer@1.0.0", "--candidate", "local:other-model", "--agree", "text",
		"--dataset", "drafts@v1", "--split", "train", "--labeled-report", labeled, "--annotations", annotations, "--rubric-version", "v1")
	if err != nil || !strings.Contains(out, "1 cases compared") || !strings.Contains(out, "measured on drafts@v1 train split") {
		t.Fatalf("eval on a frozen split: %v\n%s", err, out)
	}
	var report struct {
		Dataset struct {
			ID, Digest string
			Splits     struct{ Train, Validation, Test int }
			TestFrozen bool
		}
	}
	b, err := os.ReadFile(labeled)
	if err != nil || json.Unmarshal(b, &report) != nil || report.Dataset.ID != "drafts" || len(report.Dataset.Digest) != 64 ||
		report.Dataset.Splits.Train != 1 || !report.Dataset.TestFrozen {
		t.Fatalf("labeled report dataset block: %v\n%s", err, b)
	}
	_, err = execCLI(t, "eval", "writer@1.0.0", "--candidate", "local:other-model", "--agree", "text", "--split", "train")
	assertExit(t, err, ExitValidation)
	path := filepath.Join(t.TempDir(), "train.jsonl")
	if out, err := execCLI(t, "dataset", "export", "--dataset", "drafts@v1", "--split", "train", "-o", path); err != nil {
		t.Fatalf("export: %v\n%s", err, out)
	}
	b, err = os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var row map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(b), &row); err != nil {
		t.Fatal(err)
	}
	if row["exampleId"] != exampleID || row["split"] != "train" || row["reviewDecision"] != "approve" || row["outputContent"] == "" {
		t.Fatalf("row = %v", row)
	}
	for _, args := range [][]string{
		{"dataset", "export", "writer@1.0.0", "--dataset", "drafts@v1", "--split", "train"},
		{"dataset", "export", "--dataset", "drafts", "--split", "train"},
		{"dataset", "export", "writer@1.0.0", "--split", "test"},
		{"dataset", "export", "--dataset", "drafts@v1", "--split", "train", "--include-content"},
	} {
		_, err := execCLI(t, args...)
		assertExit(t, err, ExitValidation)
	}
	missing := filepath.Join(t.TempDir(), "missing.jsonl")
	_, err = execCLI(t, "dataset", "export", "--dataset", "drafts@v2", "--split", "train", "-o", missing)
	assertExit(t, err, ExitValidation)
	if _, err := os.Stat(missing); !os.IsNotExist(err) {
		t.Fatalf("failed export left a file: %v", err)
	}
}
