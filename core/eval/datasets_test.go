package eval_test

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/cache"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/store"
	"github.com/thettteus/workflow-execution-engine/core/validate"
)

func newDataset(t *testing.T, base string, d eval.Dataset) {
	t.Helper()
	if err := eval.CreateDataset(base, d); err != nil {
		t.Fatal(err)
	}
}

func validateFile(t *testing.T, kind validate.Kind, path string, lines bool) {
	t.Helper()
	v, err := validate.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	docs := [][]byte{b}
	if lines {
		docs = nil
		sc := bufio.NewScanner(strings.NewReader(string(b)))
		for sc.Scan() {
			docs = append(docs, []byte(sc.Text()))
		}
		if err := sc.Err(); err != nil {
			t.Fatal(err)
		}
	}
	for _, doc := range docs {
		var obj any
		if err := json.Unmarshal(doc, &obj); err != nil {
			t.Fatal(err)
		}
		if err := v.Validate(kind, obj, nil); err != nil {
			t.Fatalf("%s does not match its schema: %v\n%s", filepath.Base(path), err, doc)
		}
	}
}

// TestDatasetIdentity is REQ-DATA-01: a dataset is a validated, workspace-owned
// record that cannot be created twice.
func TestDatasetIdentity(t *testing.T) {
	base := t.TempDir()
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0", GroupInput: "pr"})
	validateFile(t, validate.KindDataset, filepath.Join(base, "datasets", "reviews", "dataset.json"), false)

	if err := eval.CreateDataset(base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"}); err == nil {
		t.Fatal("creating an existing dataset succeeded")
	}
	for _, bad := range []eval.Dataset{
		{ID: "Bad_ID", Worker: "reviewer@1.0.0"},
		{ID: "../escape", Worker: "reviewer@1.0.0"},
		{ID: "ok", Worker: "reviewer"},
		{ID: "ok", Worker: "reviewer@1.0.0@extra"},
		{ID: "ok", Worker: "@1.0.0"},
		{ID: "ok", Worker: "reviewer@"},
	} {
		if err := eval.CreateDataset(base, bad); err == nil {
			t.Fatalf("CreateDataset(%+v) succeeded", bad)
		}
	}
	// A stray folder and an interrupted create are not datasets.
	for _, dir := range []string{"Backup", "half-made"} {
		if err := os.MkdirAll(filepath.Join(base, "datasets", dir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	got, err := eval.ListDatasets(base)
	if err != nil || len(got) != 1 || got[0].GroupInput != "pr" {
		t.Fatalf("ListDatasets = %+v, %v", got, err)
	}
}

// TestDatasetExamplesDeduplicateRepeatedInputs is REQ-DATA-02/03: one example
// per distinct input, represented by the earliest run, with later repeats
// reported as duplicates; nothing recorded changes.
func TestDatasetExamplesDeduplicateRepeatedInputs(t *testing.T) {
	base := t.TempDir()
	record(t, base, &fake{}, 0, 1, 0)
	before := tree(t, filepath.Join(base, "executions"))
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"})

	examples, err := eval.Examples(base, "reviews")
	if err != nil {
		t.Fatal(err)
	}
	if len(examples) != 2 {
		t.Fatalf("examples = %d, want 2: %+v", len(examples), examples)
	}
	first := examples[0]
	if first.ExecutionID != "pr-00" || first.Node != "review" || first.Group != "pr-00" {
		t.Fatalf("first example = %+v, want pr-00/review grouped by execution", first)
	}
	if len(first.Duplicates) != 1 || first.Duplicates[0] != (eval.ExampleRef{ExecutionID: "pr-02", Node: "review"}) {
		t.Fatalf("duplicates = %+v, want pr-02", first.Duplicates)
	}
	if examples[1].ExecutionID != "pr-01" || len(examples[1].Duplicates) != 0 {
		t.Fatalf("second example = %+v", examples[1])
	}
	if first.ID == examples[1].ID || first.OutputHash == "" || len(first.InputHashes) != 1 ||
		first.Provider != "openai" || first.Model != "ref" || first.StartedAt.IsZero() {
		t.Fatalf("example lacks identity or provenance: %+v", first)
	}
	again, err := eval.Examples(base, "reviews")
	if err != nil || again[0].ID != first.ID {
		t.Fatalf("example ids are not stable: %v", err)
	}
	if tree(t, filepath.Join(base, "executions")) != before {
		t.Fatal("listing examples changed recorded executions")
	}
}

// TestDatasetExamplesSeparateEditedDefinitions is REQ-DATA-02: a Worker edited
// at an unchanged version is a different question, so the same input under
// both definitions yields two examples.
func TestDatasetExamplesSeparateEditedDefinitions(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0)
	edited := map[string]domain.Worker{"source@1.0.0": workers["source@1.0.0"], "reviewer@1.0.0": workers["reviewer@1.0.0"]}
	w := edited["reviewer@1.0.0"]
	w.Objective = "review a diff for security issues"
	edited["reviewer@1.0.0"] = w
	recordWith(t, base, f, edited, "edit", 0)
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"})

	examples, err := eval.Examples(base, "reviews")
	if err != nil {
		t.Fatal(err)
	}
	if len(examples) != 2 || examples[0].Duplicates != nil || examples[1].Duplicates != nil {
		t.Fatalf("examples = %+v, want two examples and no duplicates", examples)
	}
}

// TestDatasetExamplesGroupByWorkflowInput is REQ-DATA-02: the group key is the
// run's value for the dataset's group input.
func TestDatasetExamplesGroupByWorkflowInput(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	withInput := *flow
	withInput.Inputs = []domain.InputDecl{{Name: "pr"}}
	s := engine.New(engine.NewWorkerExecutor(engine.MapWorkerSource(workers), registry(f)),
		store.New(base), eventlog.New(base), cache.New(base))
	for i, pr := range []string{"42", "42"} {
		f.diff = i
		if _, err := s.Run(context.Background(), &withInput, engine.RunOptions{
			ExecutionID: "run-" + string(rune('a'+i)), Concurrency: 1, Workers: workers,
			Cache: engine.CacheOff, Inputs: map[string]string{"pr": pr},
		}); err != nil {
			t.Fatal(err)
		}
	}
	newDataset(t, base, eval.Dataset{ID: "by-pr", Worker: "reviewer@1.0.0", GroupInput: "pr"})
	examples, err := eval.Examples(base, "by-pr")
	if err != nil {
		t.Fatal(err)
	}
	if len(examples) != 2 || examples[0].Group != "42" || examples[1].Group != "42" {
		t.Fatalf("examples = %+v, want two examples in group 42", examples)
	}
}

// TestReviewAppendsWithoutRewriting is REQ-DATA-04: decisions are appended,
// the latest is effective, a correction must satisfy the Contract and becomes
// a new artifact, and invalid reviews append nothing.
func TestReviewAppendsWithoutRewriting(t *testing.T) {
	base := t.TempDir()
	record(t, base, &fake{}, 0, 1)
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"})
	examples, err := eval.Examples(base, "reviews")
	if err != nil {
		t.Fatal(err)
	}
	ex := examples[0]
	before := tree(t, filepath.Join(base, "executions"))
	original, err := store.New(base).Get(ex.OutputHash)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := eval.ReviewExample(base, "reviews", ex.ID, eval.DecisionApprove, "", nil); err != nil {
		t.Fatal(err)
	}
	corrected := []byte(`{"verdict":"request-changes"}`)
	r, err := eval.ReviewExample(base, "reviews", ex.ID, eval.DecisionCorrect, "misses the nil check", corrected)
	if err != nil {
		t.Fatal(err)
	}
	if r.CorrectedOutputHash == "" || r.CorrectedOutputHash == ex.OutputHash {
		t.Fatalf("correction hash = %q, want a new artifact", r.CorrectedOutputHash)
	}
	if got, err := store.New(base).Get(r.CorrectedOutputHash); err != nil || string(got) != string(corrected) {
		t.Fatalf("corrected artifact = %q, %v", got, err)
	}

	rejected := []struct {
		name              string
		id, decision, why string
		corrected         []byte
	}{
		{"correction violates the Contract", ex.ID, eval.DecisionCorrect, "x", []byte(`{"verdict":"maybe"}`)},
		{"unknown example", "nope", eval.DecisionApprove, "", nil},
		{"reject without a reason", ex.ID, eval.DecisionReject, " ", nil},
		{"correct without a reason", ex.ID, eval.DecisionCorrect, " \t\n", corrected},
		{"correct without an output", ex.ID, eval.DecisionCorrect, "x", nil},
		{"approve with an output", ex.ID, eval.DecisionApprove, "", corrected},
		{"unknown decision", ex.ID, "maybe", "x", nil},
	}
	for _, c := range rejected {
		if _, err := eval.ReviewExample(base, "reviews", c.id, c.decision, c.why, c.corrected); err == nil {
			t.Errorf("%s: review accepted", c.name)
		}
	}

	history, err := eval.Reviews(base, "reviews")
	if err != nil || len(history) != 2 || history[0].Decision != eval.DecisionApprove {
		t.Fatalf("history = %+v, %v; want approve then correct", history, err)
	}
	validateFile(t, validate.KindDatasetReview, filepath.Join(base, "datasets", "reviews", "reviews.jsonl"), true)

	examples, err = eval.Examples(base, "reviews")
	if err != nil {
		t.Fatal(err)
	}
	if examples[0].Review == nil || examples[0].Review.Decision != eval.DecisionCorrect || examples[1].Review != nil {
		t.Fatalf("effective reviews = %+v / %+v", examples[0].Review, examples[1].Review)
	}
	if examples[0].OutputHash != ex.OutputHash {
		t.Fatal("review changed the example's recorded output")
	}
	if tree(t, filepath.Join(base, "executions")) != before {
		t.Fatal("review changed recorded executions")
	}
	if got, err := store.New(base).Get(ex.OutputHash); err != nil || string(got) != string(original) {
		t.Fatalf("original artifact changed: %s, %v", got, err)
	}
	for _, decision := range []string{eval.DecisionReject, eval.DecisionApprove} {
		if _, err := eval.ReviewExample(base, "reviews", ex.ID, decision, "reviewed again", nil); err != nil {
			t.Fatal(err)
		}
		examples, err = eval.Examples(base, "reviews")
		if err != nil || examples[0].Review == nil || examples[0].Review.Decision != decision {
			t.Fatalf("effective review after %s: %+v, %v", decision, examples, err)
		}
	}
	history, err = eval.Reviews(base, "reviews")
	if err != nil || len(history) != 4 || history[0].Decision != eval.DecisionApprove ||
		history[1].CorrectedOutputHash != r.CorrectedOutputHash || history[2].Decision != eval.DecisionReject ||
		history[3].Decision != eval.DecisionApprove {
		t.Fatalf("review history changed: %+v, %v", history, err)
	}
}

// REQ-DATA-01: persisted identities must obey the same schema as new ones.
func TestDatasetRejectsInvalidStoredIdentity(t *testing.T) {
	for _, content := range []string{
		`{"id":"other","worker":"reviewer@1.0.0"}`,
		`{"id":"reviews","worker":"reviewer"}`,
		`{"id":"reviews","worker":"reviewer@1.0.0","extra":true}`,
		`{"id":"reviews","worker":"reviewer@1.0.0","groupInput":""}`,
		`null`, `{`,
	} {
		t.Run(content, func(t *testing.T) {
			base := t.TempDir()
			newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"})
			path := filepath.Join(base, "datasets", "reviews", "dataset.json")
			if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}
			if _, err := eval.LoadDataset(base, "reviews"); err == nil {
				t.Fatal("loaded invalid identity")
			}
			if _, err := eval.ListDatasets(base); err == nil {
				t.Fatal("listed invalid identity")
			}
		})
	}
}

// datasetRun builds a recorded run with controlled timestamps and outputs.
// Nodes without an output represent invocations that did not finish.
func datasetRun(t *testing.T, base, id string, at time.Time, snap engine.Snapshot, outputs map[string]string) {
	t.Helper()
	log := eventlog.New(base)
	if err := log.WriteSnapshot(id, snap); err != nil {
		t.Fatal(err)
	}
	appendEvent := func(kind domain.EventType, node string, payload map[string]any) {
		t.Helper()
		if err := log.Append(id, domain.Event{Type: kind, ExecutionID: id, NodeID: node, Timestamp: at, Payload: payload}); err != nil {
			t.Fatal(err)
		}
	}
	appendEvent(domain.ExecutionStarted, "", nil)
	for _, node := range snap.Workflow.Nodes {
		content, ok := outputs[node.ID]
		if !ok {
			continue
		}
		hash, err := store.New(base).Put([]byte(content))
		if err != nil {
			t.Fatal(err)
		}
		appendEvent(domain.ArtifactCreated, node.ID, map[string]any{"hash": hash, "type": "json"})
		appendEvent(domain.WorkerFinished, node.ID, map[string]any{"provider": "openai", "model": "ref"})
	}
}

// REQ-DATA-02/03: timestamps and lexical ids determine the representative,
// descriptions and edge ordering do not change identity, and other versions
// and unfinished nodes do not enter the dataset.
func TestDatasetExamplesSelectionAndTies(t *testing.T) {
	base := t.TempDir()
	at := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	w := workers["reviewer@1.0.0"]
	w.ContextPolicy.Mode = domain.ContextFull
	w2 := w
	w2.Version = "2.0.0"
	snap := engine.Snapshot{
		Workflow: domain.Workflow{
			Nodes: []domain.Node{
				{ID: "a", Worker: "source@1.0.0"}, {ID: "b", Worker: "source@1.0.0"},
				{ID: "review", Worker: "reviewer@1.0.0"}, {ID: "unfinished", Worker: "reviewer@1.0.0"},
				{ID: "review-copy", Worker: "reviewer@1.0.0"},
				{ID: "other-version", Worker: "reviewer@2.0.0"},
			},
			Edges: []domain.Edge{{From: "a", To: "review"}, {From: "b", To: "review"},
				{From: "a", To: "review-copy"}, {From: "b", To: "review-copy"}},
		},
		Workers: map[string]domain.Worker{"reviewer@1.0.0": w, "reviewer@2.0.0": w2},
	}
	outputs := map[string]string{"a": `{"diff":"a"}`, "b": `{"diff":"b"}`,
		"review": `{"verdict":"approve"}`, "review-copy": `{"verdict":"approve"}`, "other-version": `{"verdict":"approve"}`}
	// The lexically first execution is newer; it must not win over an older run.
	datasetRun(t, base, "aa-new", at.Add(time.Hour), snap, outputs)
	datasetRun(t, base, "z-old", at, snap, outputs)
	w.Description = "documentation only"
	snap.Workers = map[string]domain.Worker{"reviewer@1.0.0": w, "reviewer@2.0.0": w2}
	slices.Reverse(snap.Workflow.Edges)
	datasetRun(t, base, "b-old", at, snap, outputs)
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0", GroupInput: "absent"})
	before := tree(t, base)
	examples, err := eval.Examples(base, "reviews")
	if err != nil || len(examples) != 1 {
		t.Fatalf("examples = %+v, %v", examples, err)
	}
	ex := examples[0]
	if ex.ExecutionID != "b-old" || ex.Node != "review" || ex.Worker != "reviewer@1.0.0" ||
		!ex.StartedAt.Equal(at) || ex.Group != "b-old" || len(ex.InputHashes) != 2 {
		t.Fatalf("wrong representative/provenance: %+v", ex)
	}
	wantDuplicates := []eval.ExampleRef{
		{ExecutionID: "b-old", Node: "review-copy"},
		{ExecutionID: "z-old", Node: "review"}, {ExecutionID: "z-old", Node: "review-copy"},
		{ExecutionID: "aa-new", Node: "review"}, {ExecutionID: "aa-new", Node: "review-copy"},
	}
	if !slices.Equal(ex.Duplicates, wantDuplicates) {
		t.Fatalf("duplicates = %+v, want %+v", ex.Duplicates, wantDuplicates)
	}
	if tree(t, base) != before {
		t.Fatal("listing examples changed the workspace")
	}
}

// REQ-DATA-02: unavailable source artifacts must not silently remove cases.
func TestDatasetExamplesReportMissingSource(t *testing.T) {
	base := t.TempDir()
	record(t, base, &fake{}, 0)
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"})
	examples, err := eval.Examples(base, "reviews")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(base, "artifacts", examples[0].OutputHash)); err != nil {
		t.Fatal(err)
	}
	if _, err := eval.Examples(base, "reviews"); err == nil || !strings.Contains(err.Error(), "pr-00/review") {
		t.Fatalf("missing source was not identified: %v", err)
	}
}

// REQ-DATA-04: a correction uses the Contract pinned to its source run.
func TestDatasetCorrectionUsesPinnedContract(t *testing.T) {
	base := t.TempDir()
	at := time.Now().UTC()
	w := workers["reviewer@1.0.0"]
	snap := engine.Snapshot{Workflow: *flow, Workers: map[string]domain.Worker{"reviewer@1.0.0": w}}
	outputs := map[string]string{"fetch": `{"diff":"a"}`, "review": `{"verdict":"approve"}`}
	datasetRun(t, base, "original", at, snap, outputs)
	w.Contract.OutputSchema = map[string]any{"type": "object", "required": []any{"newField"}}
	snap.Workers = map[string]domain.Worker{"reviewer@1.0.0": w}
	datasetRun(t, base, "changed", at.Add(time.Hour), snap, outputs)
	newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"})
	examples, err := eval.Examples(base, "reviews")
	if err != nil || len(examples) != 2 {
		t.Fatalf("examples = %+v, %v", examples, err)
	}
	before := tree(t, filepath.Join(base, "executions"))
	corrected := []byte(`{"verdict":"request-changes"}`)
	if _, err := eval.ReviewExample(base, "reviews", examples[0].ID, eval.DecisionCorrect, "fix", corrected); err != nil {
		t.Fatalf("original contract was not used: %v", err)
	}
	if _, err := eval.ReviewExample(base, "reviews", examples[1].ID, eval.DecisionCorrect, "fix", corrected); err == nil {
		t.Fatal("correction bypassed changed pinned contract")
	}
	if tree(t, filepath.Join(base, "executions")) != before {
		t.Fatal("correction changed source definitions or logs")
	}
}

// REQ-DATA-04: corrupted histories cannot be read as valid or appended to.
func TestDatasetReviewRejectsCorruptHistory(t *testing.T) {
	for _, content := range []string{
		`{"exampleId":"x","decision":"reject","reason":"   ","at":"2026-12-01T00:00:00Z"}` + "\n",
		`{"exampleId":"x","decision":"correct","reason":"fix","at":"2026-12-01T00:00:00Z"}` + "\n",
		`{"exampleId":"x","decision":"approve","at":"2026-12-01T00:00:00Z"}`,
		"{\n", "null\n",
	} {
		t.Run(content, func(t *testing.T) {
			base := t.TempDir()
			record(t, base, &fake{}, 0)
			newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"})
			examples, err := eval.Examples(base, "reviews")
			if err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(base, "datasets", "reviews", "reviews.jsonl")
			if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}
			before := tree(t, base)
			if _, err := eval.Reviews(base, "reviews"); err == nil {
				t.Fatal("read corrupt history")
			}
			if _, err := eval.ReviewExample(base, "reviews", examples[0].ID, eval.DecisionApprove, "", nil); err == nil {
				t.Fatal("appended to corrupt history")
			}
			if tree(t, base) != before {
				t.Fatal("failed review changed workspace")
			}
		})
	}
}

// REQ-DATA-01/04: filesystem failures return errors and leave source data intact.
func TestDatasetFilesystemErrors(t *testing.T) {
	t.Run("dataset parent is a file", func(t *testing.T) {
		base := t.TempDir()
		if err := os.WriteFile(eval.DatasetsDir(base), []byte("preserve"), 0o644); err != nil {
			t.Fatal(err)
		}
		before := tree(t, base)
		if err := eval.CreateDataset(base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"}); err == nil {
			t.Fatal("created dataset through a file")
		}
		if tree(t, base) != before {
			t.Fatal("failed creation changed workspace")
		}
	})
	t.Run("review path is a directory", func(t *testing.T) {
		base := t.TempDir()
		record(t, base, &fake{}, 0)
		newDataset(t, base, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"})
		examples, err := eval.Examples(base, "reviews")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.Mkdir(filepath.Join(base, "datasets", "reviews", "reviews.jsonl"), 0o755); err != nil {
			t.Fatal(err)
		}
		before := tree(t, base)
		if _, err := eval.ReviewExample(base, "reviews", examples[0].ID, eval.DecisionCorrect,
			"fix", []byte(`{"verdict":"request-changes"}`)); err == nil {
			t.Fatal("correction succeeded with an unwritable review path")
		}
		if tree(t, base) != before {
			t.Fatal("failed review changed workspace")
		}
	})
}
