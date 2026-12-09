package eval_test

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/validate"
)

func TestExportDatasetWritesProductionAndCounterfactualRows(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0, 1)
	if _, err := eval.Run(context.Background(), base, registry(f), eval.Options{
		Worker: "reviewer@1.0.0", Candidates: []domain.ModelConfig{{Provider: "openai", Model: "gpt-4o-mini"}}, Agree: []string{"verdict"},
	}); err != nil {
		t.Fatal(err)
	}

	var out bytes.Buffer
	if err := eval.ExportDataset(&out, eval.DatasetOptions{Workspace: base, Worker: "reviewer@1.0.0"}); err != nil {
		t.Fatal(err)
	}
	rows := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(rows) != 4 {
		t.Fatalf("rows = %d, want 4 (2 production + 2 counterfactual):\n%s", len(rows), out.String())
	}
	validator, err := validate.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range rows {
		var row map[string]any
		if err := json.Unmarshal([]byte(line), &row); err != nil {
			t.Fatal(err)
		}
		if _, ok := row["inputContent"]; ok {
			t.Fatalf("default export included input content: %s", line)
		}
		if _, ok := row["outputContent"]; ok {
			t.Fatalf("default export included output content: %s", line)
		}
		if row["inputHashes"] == nil || row["outputHash"] == nil {
			t.Fatalf("row lacks hashes: %s", line)
		}
		if _, ok := row["latencyMs"]; !ok {
			t.Fatalf("row lacks latencyMs: %s", line)
		}
		if err := validator.Validate(validate.KindRoutingDatasetRow, row, nil); err != nil {
			t.Fatalf("exported row does not match routing dataset schema: %v\n%s", err, line)
		}
	}
}

func TestExportDatasetIncludesContentOnlyWhenRequested(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0)
	var out bytes.Buffer
	if err := eval.ExportDataset(&out, eval.DatasetOptions{
		Workspace: base, Worker: "reviewer@1.0.0", IncludeContent: true,
	}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "inputContent") || !strings.Contains(out.String(), "outputContent") {
		t.Fatalf("content opt-in missing fields: %s", out.String())
	}
}
