package eval_test

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/eval"
)

func TestSaveAndExportAnnotationPersistsWithoutModelCalls(t *testing.T) {
	workspace := t.TempDir()
	if err := os.MkdirAll(filepath.Join(eval.Dir(workspace)), 0o755); err != nil {
		t.Fatal(err)
	}
	report := &eval.Report{ID: "eval-1", Worker: "reviewer@1.2.0", Reference: "openai:gpt-4.1", Rows: []eval.Row{{
		ExecutionID: "exec-1", Node: "review", Reference: "openai:gpt-4.1", Provider: "local-mlx", Model: "qwen", Status: eval.StatusPassed,
	}}}
	b, err := json.Marshal(report)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(eval.Dir(workspace), "eval-1.json"), b, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := eval.SaveAndExportAnnotation(workspace, "eval-1", eval.LabeledAnnotation{
		ExecutionID: "exec-1", Node: "review", Group: "pr-review", Cohort: "test", Expected: "A", Source: "human", Reason: "The change is correct.",
	}, "pr-review-verdict-v1"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(eval.AnnotationFile(workspace, "eval-1")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(eval.Dir(workspace), "eval-1.labeled.json")); err != nil {
		t.Fatal(err)
	}
	// A case the report never evaluated is refused, so it cannot break later exports.
	if _, err := eval.SaveAnnotation(workspace, "eval-1", eval.LabeledAnnotation{
		ExecutionID: "exec-typo", Node: "review", Group: "pr-review", Cohort: "test", Expected: "A", Source: "human", Reason: "x",
	}); err == nil || !strings.Contains(err.Error(), "has no case") {
		t.Fatalf("unknown case error = %v", err)
	}
	if err := eval.ExportSavedLabeledReport(workspace, "eval-1", "pr-review-verdict-v1", ""); err != nil {
		t.Fatalf("export after refused label: %v", err)
	}
}

func TestExportLabeledReportUsesIndependentAnnotations(t *testing.T) {
	report := &eval.Report{
		ID: "eval-1", Worker: "reviewer@1.2.0", Reference: "openai:gpt-4.1",
		Rows: []eval.Row{
			{ExecutionID: "exec-1", Node: "review", Reference: "openai:gpt-4.1", ReferenceHash: strings.Repeat("a", 64), Provider: "openai", Model: "gpt-4o-mini", Status: eval.StatusPassed, CostUSD: 0.01, Tokens: 12, LatencyMs: 40},
			{ExecutionID: "exec-2", Node: "review", Reference: "openai:gpt-4.1", ReferenceHash: strings.Repeat("c", 64), Provider: "openai", Model: "gpt-4o-mini", Status: eval.StatusError, Error: "provider unavailable"},
		},
	}
	var out bytes.Buffer
	err := eval.ExportLabeledReport(&out, report, eval.LabeledReportOptions{
		RubricVersion: "issue-triage-v1",
		Annotations:   []eval.LabeledAnnotation{{ExecutionID: "exec-1", Node: "review", Group: "repo-a", Cohort: "test", Expected: "A", Source: "human", Reason: "The diff fixes the reported bug.", Observed: map[string]string{"openai:gpt-4o-mini": "A"}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(out.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got["schemaVersion"] != float64(1) || got["rubricVersion"] != "issue-triage-v1" {
		t.Fatalf("header = %#v", got)
	}
	cases := got["cases"].([]any)
	if len(cases) != 1 {
		t.Fatalf("cases = %d, want only independently annotated cases", len(cases))
	}
	results := cases[0].(map[string]any)["results"].([]any)
	if results[0].(map[string]any)["label"] != "A" {
		t.Fatalf("observed label was not preserved: %#v", results[0])
	}
}

func TestExportLabeledReportRejectsMissingIndependentAnnotation(t *testing.T) {
	err := eval.ExportLabeledReport(&bytes.Buffer{}, &eval.Report{ID: "eval-1", Rows: []eval.Row{{ExecutionID: "e", Node: "n"}}}, eval.LabeledReportOptions{RubricVersion: "v1"})
	if err == nil || !strings.Contains(err.Error(), "independent annotation") {
		t.Fatalf("error = %v, want missing annotation error", err)
	}
}
