package eval_test

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/store"
	"github.com/thettteus/workflow-execution-engine/core/validate"
)

func versionFile(base string, n int) string {
	return filepath.Join(base, "datasets", "reviews", "versions", fmt.Sprintf("v%d.json", n))
}

func readFile(t *testing.T, path string) []byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// versionExamples creates real workspace records with controlled group times.
func versionExamples(t *testing.T, base string, groups []string, offsets []int) []eval.Example {
	t.Helper()
	at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	for i, group := range groups {
		snap := engine.Snapshot{Workflow: *flow, Workers: workers, Inputs: map[string]string{"subject": group}}
		datasetRun(t, base, fmt.Sprintf("run-%02d", i), at.Add(time.Duration(offsets[i])*time.Hour), snap,
			map[string]string{"fetch": fmt.Sprintf(`{"diff":"change-%d"}`, i), "review": `{"verdict":"approve"}`})
	}
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0", GroupInput: "subject"})
	examples, err := eval.Examples(base, "reviews")
	if err != nil {
		t.Fatal(err)
	}
	return examples
}

func approveExamples(t *testing.T, base string, examples []eval.Example) {
	t.Helper()
	for _, ex := range examples {
		if _, err := eval.ReviewExample(base, "reviews", ex.ID, eval.DecisionApprove, "", nil); err != nil {
			t.Fatal(err)
		}
	}
}

// REQ-DATA-05/06: whole groups are ordered by their earliest approved example,
// ties use group keys, and the latest reviews determine inclusion and output.
func TestDatasetFreezeTemporalGroups(t *testing.T) {
	base := t.TempDir()
	examples := versionExamples(t, base,
		[]string{"zeta", "alpha", "middle", "validation", "test", "alpha", "rejected", "unreviewed"},
		[]int{0, 0, 1, 2, 3, 100, 200, 300})
	for _, ex := range examples {
		if ex.Group == "unreviewed" {
			continue
		}
		decision, reason := eval.DecisionApprove, ""
		if ex.Group == "rejected" {
			decision, reason = eval.DecisionReject, "not suitable"
		}
		if _, err := eval.ReviewExample(base, "reviews", ex.ID, decision, reason, nil); err != nil {
			t.Fatal(err)
		}
	}
	// A repeated execution must be recorded as a duplicate, not a new group.
	snap := engine.Snapshot{Workflow: *flow, Workers: workers, Inputs: map[string]string{"subject": "zeta"}}
	datasetRun(t, base, "duplicate", time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC), snap,
		map[string]string{"fetch": `{"diff":"change-0"}`, "review": `{"verdict":"approve"}`})
	corrected := []byte(`{"verdict":"request-changes"}`)
	r, err := eval.ReviewExample(base, "reviews", examples[0].ID, eval.DecisionCorrect, "missed a defect", corrected)
	if err != nil {
		t.Fatal(err)
	}
	beforeExecutions := tree(t, filepath.Join(base, "executions"))
	beforeArtifacts := tree(t, filepath.Join(base, "artifacts"))
	beforeReviews := string(readFile(t, filepath.Join(base, "datasets", "reviews", "reviews.jsonl")))
	m, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{Validation: .2, Test: .2})
	if err != nil {
		t.Fatal(err)
	}
	if m.SchemaVersion != 1 || m.DatasetID != "reviews" || m.Version != 1 || m.Worker != "reviewer@1.0.0" ||
		m.GroupInput != "subject" || m.CreatedAt.IsZero() || len(m.Digest) != 64 || len(m.Rows) != 6 ||
		m.Excluded.Rejected != 1 || m.Excluded.Unreviewed != 1 {
		t.Fatalf("incomplete manifest: %+v", m)
	}
	wantGroups := []string{"alpha", "alpha", "zeta", "middle", "validation", "test"}
	for i, row := range m.Rows {
		wantSplit := eval.SplitTrain
		if row.Group == "validation" {
			wantSplit = eval.SplitValidation
		} else if row.Group == "test" {
			wantSplit = eval.SplitTest
		}
		if row.Group != wantGroups[i] || row.Split != wantSplit || row.Node != "review" ||
			row.Provider != "openai" || row.Model != "ref" || len(row.InputHashes) != 1 {
			t.Fatalf("wrong row %d: %+v", i, row)
		}
		if row.ExampleID == examples[0].ID {
			if row.ReviewDecision != eval.DecisionCorrect || row.EffectiveOutputHash != r.CorrectedOutputHash ||
				row.OriginalOutputHash != examples[0].OutputHash {
				t.Fatalf("correction was not frozen: %+v", row)
			}
		} else if row.ReviewDecision != eval.DecisionApprove || row.EffectiveOutputHash != row.OriginalOutputHash {
			t.Fatalf("approved output changed: %+v", row)
		}
	}
	if len(m.Duplicates) != 1 || m.Duplicates[0].ExampleID != examples[0].ID ||
		len(m.Duplicates[0].Invocations) != 1 || m.Duplicates[0].Invocations[0].ExecutionID != "duplicate" {
		t.Fatalf("duplicates lost: %+v", m.Duplicates)
	}
	validateFile(t, validate.KindDatasetVersion, versionFile(base, 1), false)
	loaded, err := eval.LoadDatasetVersion(base, "reviews", 1)
	if err != nil || !reflect.DeepEqual(m, loaded) {
		t.Fatalf("manifest roundtrip: %+v, %v", loaded, err)
	}
	if tree(t, filepath.Join(base, "executions")) != beforeExecutions ||
		tree(t, filepath.Join(base, "artifacts")) != beforeArtifacts ||
		string(readFile(t, filepath.Join(base, "datasets", "reviews", "reviews.jsonl"))) != beforeReviews {
		t.Fatal("freeze changed sources or reviews")
	}
}

// REQ-DATA-05: ceiling keeps a requested holdout nonempty, zero ratios reserve
// nothing, and invalid/undersized splits leave the workspace untouched.
func TestDatasetFreezeRatios(t *testing.T) {
	t.Run("ceiling and zero", func(t *testing.T) {
		base := t.TempDir()
		examples := versionExamples(t, base, []string{"a", "b", "c"}, []int{0, 1, 2})
		approveExamples(t, base, examples)
		for _, tc := range []struct {
			ratios eval.SplitRatios
			want   []eval.Split
		}{
			{eval.SplitRatios{Validation: .01, Test: .01}, []eval.Split{eval.SplitTrain, eval.SplitValidation, eval.SplitTest}},
			{eval.SplitRatios{}, []eval.Split{eval.SplitTrain, eval.SplitTrain, eval.SplitTrain}},
			{eval.SplitRatios{Test: .01}, []eval.Split{eval.SplitTrain, eval.SplitTrain, eval.SplitTest}},
			{eval.SplitRatios{Validation: .01}, []eval.Split{eval.SplitTrain, eval.SplitTrain, eval.SplitValidation}},
			{eval.SplitRatios{Test: 1e-12}, []eval.Split{eval.SplitTrain, eval.SplitTrain, eval.SplitTest}},
			{eval.SplitRatios{Validation: 1e-12}, []eval.Split{eval.SplitTrain, eval.SplitTrain, eval.SplitValidation}},
			{eval.SplitRatios{Test: .3333333334}, []eval.Split{eval.SplitTrain, eval.SplitTest, eval.SplitTest}},
			{eval.SplitRatios{Validation: .3333333334}, []eval.Split{eval.SplitTrain, eval.SplitValidation, eval.SplitValidation}},
			{eval.SplitRatios{Test: math.SmallestNonzeroFloat64}, []eval.Split{eval.SplitTrain, eval.SplitTrain, eval.SplitTest}},
		} {
			m, err := eval.FreezeDataset(base, "reviews", tc.ratios)
			if err != nil {
				t.Fatal(err)
			}
			for i, row := range m.Rows {
				if row.Split != tc.want[i] {
					t.Fatalf("ratios %+v: row %d split %s, want %s", tc.ratios, i, row.Split, tc.want[i])
				}
			}
		}
	})
	t.Run("float noise", func(t *testing.T) {
		// 0.07 × 100 is 7.000000000000001 in float64; the share must stay 7.
		base := t.TempDir()
		groups, offsets := make([]string, 100), make([]int, 100)
		for i := range groups {
			groups[i], offsets[i] = fmt.Sprintf("g%03d", i), i
		}
		approveExamples(t, base, versionExamples(t, base, groups, offsets))
		m, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{Test: .07})
		if err != nil {
			t.Fatal(err)
		}
		tests := 0
		for _, row := range m.Rows {
			if row.Split == eval.SplitTest {
				tests++
			}
		}
		if tests != 7 {
			t.Fatalf("test groups = %d, want 7", tests)
		}
	})
	t.Run("invalid", func(t *testing.T) {
		base := t.TempDir()
		examples := versionExamples(t, base, []string{"a"}, []int{0})
		approveExamples(t, base, examples)
		before := tree(t, base)
		for _, r := range []eval.SplitRatios{
			{Test: -.1}, {Validation: -.1}, {Test: 1}, {Validation: .5, Test: .5},
			{Validation: 2}, {Test: math.NaN()}, {Validation: math.NaN()},
			{Test: math.Inf(1)}, {Validation: math.Inf(-1)}, {Test: .1},
		} {
			if _, err := eval.FreezeDataset(base, "reviews", r); err == nil {
				t.Fatalf("invalid or undersized split accepted: %+v", r)
			}
			if tree(t, base) != before {
				t.Fatal("failed freeze changed workspace")
			}
		}
		if _, err := eval.ReviewExample(base, "reviews", examples[0].ID, eval.DecisionReject, "exclude", nil); err != nil {
			t.Fatal(err)
		}
		if _, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{}); err == nil || !strings.Contains(err.Error(), "0 approved groups") {
			t.Fatalf("empty dataset not explained: %v", err)
		}
	})
}

// REQ-DATA-06: newer reviews and runs cannot alter an existing manifest;
// versions are numeric, increasing, and independently readable from disk.
func TestDatasetVersionsAreImmutable(t *testing.T) {
	base := t.TempDir()
	examples := versionExamples(t, base, []string{"a", "b", "c"}, []int{0, 1, 2})
	approveExamples(t, base, examples)
	first, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{})
	if err != nil {
		t.Fatal(err)
	}
	original := string(readFile(t, versionFile(base, 1)))
	if _, err := eval.ReviewExample(base, "reviews", examples[0].ID, eval.DecisionReject, "reconsidered", nil); err != nil {
		t.Fatal(err)
	}
	for n := 2; n <= 12; n++ {
		m, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{})
		if err != nil || m.Version != n || len(m.Rows) != 2 || m.Excluded.Rejected != 1 {
			t.Fatalf("version %d: %+v, %v", n, m, err)
		}
	}
	if string(readFile(t, versionFile(base, 1))) != original {
		t.Fatal("existing manifest was overwritten")
	}
	// Source runs may no longer be available: the frozen manifest is still a
	// complete, independently readable record of the selected provenance.
	if err := os.RemoveAll(filepath.Join(base, "executions")); err != nil {
		t.Fatal(err)
	}
	loaded, err := eval.LoadDatasetVersion(base, "reviews", 1)
	if err != nil || !reflect.DeepEqual(first, loaded) {
		t.Fatalf("frozen version changed after review/source deletion: %+v, %v", loaded, err)
	}
	versions, err := eval.DatasetVersions(base, "reviews")
	if err != nil || len(versions) != 12 {
		t.Fatalf("versions = %+v, %v", versions, err)
	}
	for i, m := range versions {
		if m.Version != i+1 {
			t.Fatalf("versions are not numeric: %+v", versions)
		}
	}
}

// REQ-DATA-06: createdAt, version, and digest are excluded from the digest.
// Edited payloads, identities, unknown fields, and malformed JSON are refused.
func TestDatasetManifestIntegrity(t *testing.T) {
	base := t.TempDir()
	examples := versionExamples(t, base, []string{"a"}, []int{0})
	approveExamples(t, base, examples)
	original, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{})
	if err != nil {
		t.Fatal(err)
	}
	raw := readFile(t, versionFile(base, 1))
	for _, field := range []string{"rows", "version", "datasetId", "unknown", "createdAt", "digest", "malformed"} {
		t.Run(field, func(t *testing.T) {
			var doc map[string]any
			if err := json.Unmarshal(raw, &doc); err != nil {
				t.Fatal(err)
			}
			n := 1
			switch field {
			case "rows":
				doc["rows"].([]any)[0].(map[string]any)["effectiveOutputHash"] = strings.Repeat("0", 64)
			case "version":
				doc["version"], n = 2, 2
			case "datasetId":
				doc["datasetId"] = "other"
			case "unknown":
				doc["unknown"] = true
			case "createdAt":
				doc["createdAt"] = "2025-01-01T00:00:00Z"
			case "digest":
				doc["digest"] = strings.Repeat("0", 64)
			}
			b, err := json.MarshalIndent(doc, "", "  ")
			if err != nil {
				t.Fatal(err)
			}
			if field == "malformed" {
				b = []byte("{")
			}
			if err := os.WriteFile(versionFile(base, n), b, 0o644); err != nil {
				t.Fatal(err)
			}
			m, err := eval.LoadDatasetVersion(base, "reviews", n)
			if field == "createdAt" || field == "version" {
				if err != nil || m.Digest != original.Digest {
					t.Fatalf("%s or JSON formatting changed digest: %+v, %v", field, m, err)
				}
			} else if err == nil {
				t.Fatalf("accepted modified %s", field)
			} else if _, err := eval.DatasetVersions(base, "reviews"); err == nil {
				t.Fatalf("listed modified %s as valid", field)
			}
			if err := os.WriteFile(versionFile(base, 1), raw, 0o644); err != nil {
				t.Fatal(err)
			}
			if n != 1 {
				if err := os.Remove(versionFile(base, n)); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
	if _, err := eval.LoadDatasetVersion(base, "reviews", 0); err == nil {
		t.Fatal("accepted version zero")
	}
	if _, err := eval.LoadDatasetVersion(base, "../escape", 1); err == nil {
		t.Fatal("accepted invalid dataset id")
	}
	// Freezing identical reviews again gives a new version with the same identity.
	next, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{})
	if err != nil || next.Version != 2 || next.Digest != original.Digest {
		t.Fatalf("identical content changed digest: %+v, %v", next, err)
	}
	if got, err := store.New(base).Get(original.Rows[0].OriginalOutputHash); err != nil || len(got) == 0 {
		t.Fatalf("original output lost: %s, %v", got, err)
	}
}

// REQ-DATA-06: allocation uses the highest filename, not the file count, and
// does not overwrite existing files even when multiple local freezes overlap.
func TestDatasetVersionAllocation(t *testing.T) {
	t.Run("gap", func(t *testing.T) {
		base := t.TempDir()
		examples := versionExamples(t, base, []string{"a"}, []int{0})
		approveExamples(t, base, examples)
		for i := 0; i < 3; i++ {
			if _, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{}); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.Remove(versionFile(base, 2)); err != nil {
			t.Fatal(err)
		}
		before := string(readFile(t, versionFile(base, 3)))
		m, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{})
		if err != nil || m.Version != 4 || string(readFile(t, versionFile(base, 3))) != before {
			t.Fatalf("allocation after gap: %+v, %v", m, err)
		}
	})
	t.Run("overlapping freezes", func(t *testing.T) {
		base := t.TempDir()
		examples := versionExamples(t, base, []string{"a"}, []int{0})
		approveExamples(t, base, examples)
		type result struct {
			manifest eval.DatasetVersion
			err      error
		}
		results := make(chan result, 8)
		var wg sync.WaitGroup
		for i := 0; i < cap(results); i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				m, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{})
				results <- result{m, err}
			}()
		}
		wg.Wait()
		close(results)
		seen := map[int]bool{}
		for result := range results {
			if result.err != nil {
				t.Fatalf("overlapping freeze failed instead of taking the next number: %v", result.err)
			}
			seen[result.manifest.Version] = true
			loaded, err := eval.LoadDatasetVersion(base, "reviews", result.manifest.Version)
			if err != nil || !reflect.DeepEqual(loaded, result.manifest) {
				t.Fatalf("successful freeze was overwritten: %+v, %v", loaded, err)
			}
		}
		versions, err := eval.DatasetVersions(base, "reviews")
		if err != nil || len(seen) != cap(results) || len(versions) != cap(results) {
			t.Fatalf("distinct=%d, saved=%d, err=%v", len(seen), len(versions), err)
		}
	})
	t.Run("leftover temporary file", func(t *testing.T) {
		base := t.TempDir()
		examples := versionExamples(t, base, []string{"a"}, []int{0})
		approveExamples(t, base, examples)
		dir := filepath.Join(base, "datasets", "reviews", "versions")
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		// What a crash mid-write leaves behind: never a partial vN.json.
		if err := os.WriteFile(filepath.Join(dir, ".tmp-v1.json-123"), []byte(`{"trunc`), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{}); err != nil {
			t.Fatal(err)
		}
		if versions, err := eval.DatasetVersions(base, "reviews"); err != nil || len(versions) != 1 {
			t.Fatalf("versions=%d, err=%v", len(versions), err)
		}
	})
	t.Run("versions path is a file", func(t *testing.T) {
		base := t.TempDir()
		examples := versionExamples(t, base, []string{"a"}, []int{0})
		approveExamples(t, base, examples)
		path := filepath.Join(base, "datasets", "reviews", "versions")
		if err := os.WriteFile(path, []byte("preserve"), 0o644); err != nil {
			t.Fatal(err)
		}
		before := tree(t, base)
		if _, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{}); err == nil {
			t.Fatal("freeze accepted invalid storage path")
		}
		if tree(t, base) != before {
			t.Fatal("failed freeze changed workspace")
		}
	})
}

// REQ-DATA-07: rows of one split carry verified content, in manifest order,
// and a missing or altered artifact fails without writing anything.
func TestDatasetExportVersion(t *testing.T) {
	base := t.TempDir()
	examples := versionExamples(t, base, []string{"a", "b", "c"}, []int{0, 1, 2})
	approveExamples(t, base, examples[1:])
	corrected := []byte(`{"verdict":"request-changes"}`)
	r, err := eval.ReviewExample(base, "reviews", examples[0].ID, eval.DecisionCorrect, "missed a defect", corrected)
	if err != nil {
		t.Fatal(err)
	}
	m, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{Test: .3})
	if err != nil {
		t.Fatal(err)
	}
	export := func(split eval.Split) ([]eval.TrainingRow, string, error) {
		var out strings.Builder
		err := eval.ExportDatasetVersion(&out, base, "reviews", 1, split)
		var rows []eval.TrainingRow
		for _, line := range strings.Split(strings.TrimSpace(out.String()), "\n") {
			if line == "" {
				continue
			}
			var row eval.TrainingRow
			if err := json.Unmarshal([]byte(line), &row); err != nil {
				t.Fatal(err)
			}
			rows = append(rows, row)
		}
		return rows, out.String(), err
	}
	train, _, err := export(eval.SplitTrain)
	if err != nil || len(train) != 2 || train[0].ExampleID != examples[0].ID || train[1].ExampleID != examples[1].ID {
		t.Fatalf("train rows = %+v, %v", train, err)
	}
	first := train[0]
	if first.DatasetID != "reviews" || first.Version != 1 || first.Digest != m.Digest || first.Split != eval.SplitTrain ||
		first.Worker != "reviewer@1.0.0" || first.ExecutionID != examples[0].ExecutionID || first.Node != examples[0].Node ||
		first.OutputContent != string(corrected) || first.ReviewDecision != eval.DecisionCorrect ||
		!strings.Contains(strings.Join(first.InputContent, "\n"), "change-0") {
		t.Fatalf("train row = %+v", first)
	}
	if test, _, err := export(eval.SplitTest); err != nil || len(test) != 1 || test[0].ExampleID != examples[2].ID ||
		test[0].OutputContent != `{"verdict":"approve"}` {
		t.Fatalf("test rows = %+v, %v", test, err)
	}
	if rows, _, err := export(eval.SplitValidation); err != nil || len(rows) != 0 {
		t.Fatalf("empty split = %+v, %v", rows, err)
	}
	if _, _, err := export("holdout"); err == nil {
		t.Fatal("accepted an unknown split")
	}
	artifact := filepath.Join(base, "artifacts", r.CorrectedOutputHash)
	if err := os.WriteFile(artifact, []byte(`{"verdict":"approve"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, out, err := export(eval.SplitTrain); err == nil || out != "" {
		t.Fatalf("altered artifact: out=%q, err=%v", out, err)
	}

	if err := os.Remove(artifact); err != nil {
		t.Fatal(err)
	}
	if _, out, err := export(eval.SplitTrain); err == nil || out != "" {
		t.Fatalf("missing artifact: out=%q, err=%v", out, err)
	}
}

// REQ-DATA-07: an input whose bytes match their hash but are not text is
// refused, because JSON would silently rewrite it.
func TestDatasetExportRefusesNonTextContent(t *testing.T) {
	base := t.TempDir()
	snap := engine.Snapshot{Workflow: *flow, Workers: workers, Inputs: map[string]string{"subject": "a"}}
	datasetRun(t, base, "run-binary", time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC), snap,
		map[string]string{"fetch": "\xff\xfe", "review": `{"verdict":"approve"}`})
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0", GroupInput: "subject"})
	examples, err := eval.Examples(base, "reviews")
	if err != nil || len(examples) != 1 {
		t.Fatalf("examples = %+v, %v", examples, err)
	}
	approveExamples(t, base, examples)
	if _, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{}); err != nil {
		t.Fatal(err)
	}
	var out strings.Builder
	err = eval.ExportDatasetVersion(&out, base, "reviews", 1, eval.SplitTrain)
	if err == nil || !strings.Contains(err.Error(), "not UTF-8") || out.Len() != 0 {
		t.Fatalf("non-text input: out=%q, err=%v", out.String(), err)
	}
}

// REQ-DATA-08: an evaluation on a frozen split runs only that split's cases,
// names the version it measured on, and refuses data that no longer matches.
func TestEvaluateFrozenSplit(t *testing.T) {
	base := t.TempDir()
	examples := versionExamples(t, base, []string{"a", "b", "c", "d"}, []int{0, 1, 2, 3})
	approveExamples(t, base, examples[:3])
	// run-03 recorded "approve"; the reviewer corrected it to what gpt-4.1 answers.
	r, err := eval.ReviewExample(base, "reviews", examples[3].ID, eval.DecisionCorrect, "odd diff", []byte(`{"verdict":"request-changes"}`))
	if err != nil {
		t.Fatal(err)
	}
	m, err := eval.FreezeDataset(base, "reviews", eval.SplitRatios{Test: .5})
	if err != nil {
		t.Fatal(err)
	}
	f := &fake{}
	opts := eval.Options{Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4.1"), Agree: []string{"verdict"},
		Dataset: &eval.DatasetSplit{ID: "reviews", Version: 1, Split: eval.SplitTest}}
	rep, err := eval.Run(context.Background(), base, registry(f), opts)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, r := range rep.Rows {
		ids = append(ids, r.ExecutionID)
	}
	if rep.Cases != 2 || strings.Join(ids, ",") != "run-02,run-03" || len(rep.Skipped) != 0 ||
		*rep.Dataset != (eval.DatasetSplit{ID: "reviews", Version: 1, Digest: m.Digest, Split: eval.SplitTest}) {
		t.Fatalf("cases = %d, rows = %v, skipped = %v, dataset = %+v", rep.Cases, ids, rep.Skipped, rep.Dataset)
	}
	// The correction, not the recorded output, is the reference.
	last := rep.Rows[1]
	if !rep.Rows[0].Agree || !last.Agree || last.ReferenceHash != r.CorrectedOutputHash ||
		fmt.Sprint(last.ReferenceValues) != "[request-changes]" {
		t.Fatalf("rows = %+v", rep.Rows)
	}
	if got := *m.Labeled(); got != (eval.LabeledDataset{ID: "reviews", Digest: m.Digest, Train: 2, Test: 2, TestFrozen: true}) {
		t.Fatalf("labeled dataset = %+v", got)
	}

	for name, d := range map[string]eval.DatasetSplit{
		"unknown split":   {ID: "reviews", Version: 1, Split: "holdout"},
		"missing version": {ID: "reviews", Version: 2, Split: eval.SplitTest},
	} {
		opts.Dataset = &d
		if _, err := eval.Run(context.Background(), base, registry(f), opts); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	opts.Dataset = &eval.DatasetSplit{ID: "reviews", Version: 1, Split: eval.SplitTest}
	other := opts
	other.Worker = "source@1.0.0"
	if _, err := eval.Run(context.Background(), base, registry(f), other); err == nil || !strings.Contains(err.Error(), "reviewer@1.0.0") {
		t.Errorf("other Worker: err = %v", err)
	}
	if err := os.RemoveAll(filepath.Join(base, "executions", "run-03")); err != nil {
		t.Fatal(err)
	}
	if _, err := eval.Run(context.Background(), base, registry(f), opts); err == nil || !strings.Contains(err.Error(), "1 of 2") {
		t.Errorf("missing frozen case: err = %v", err)
	}
}
