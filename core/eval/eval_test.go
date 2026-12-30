package eval_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/cache"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/store"
)

// fake plays every model by name. The source Worker emits the diff number set
// for the run; reviewers read it back from their prompt and answer by model:
//   - "ref" (unpriced): approve even diffs, request changes on odd ones;
//   - "gpt-4o-mini": agrees with "ref" on diffs 0..7, flips 8 and 9;
//   - "gpt-4.1": always agrees, and costs US$ 0.10 per call (50,000 input tokens);
//   - "broken": never returns valid output.
type fake struct {
	mu      sync.Mutex
	diff    int
	prompts map[string][]string
}

var diffRe = regexp.MustCompile(`change-(\d+)`)

func (f *fake) Complete(_ context.Context, msgs []model.Message, p model.Params) (model.Response, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var prompt strings.Builder
	for _, m := range msgs {
		prompt.WriteString(m.Content)
	}
	if f.prompts == nil {
		f.prompts = map[string][]string{}
	}
	f.prompts[p.Model] = append(f.prompts[p.Model], prompt.String())
	if p.Model == "src" {
		return model.Response{Content: fmt.Sprintf(`{"diff":"change-%d"}`, f.diff)}, nil
	}
	m := diffRe.FindStringSubmatch(prompt.String())
	n, _ := strconv.Atoi(m[1])
	verdict := map[bool]string{true: "approve", false: "request-changes"}
	switch p.Model {
	case "ref":
		return model.Response{Content: fmt.Sprintf(`{"verdict":%q}`, verdict[n%2 == 0])}, nil
	case "gpt-4o-mini":
		return model.Response{Content: fmt.Sprintf(`{"verdict":%q}`, verdict[(n%2 == 0) != (n >= 8)]), InputTokens: 1000}, nil
	case "gpt-4.1":
		return model.Response{Content: fmt.Sprintf(`{"verdict":%q}`, verdict[n%2 == 0]), InputTokens: 50_000}, nil
	default:
		return model.Response{Content: `{"nope":1}`}, nil
	}
}

func registry(f *fake) *model.Registry {
	r := model.NewRegistry()
	r.Register("openai", f)
	return r
}

var workers = map[string]domain.Worker{
	"source@1.0.0": {
		ID: "source", Version: "1.0.0", Objective: "fetch a diff",
		Contract: domain.Contract{Goal: "emit the diff", OutputSchema: map[string]any{"type": "object"}},
		Model:    domain.ModelConfig{Provider: "openai", Model: "src"},
	},
	"reviewer@1.0.0": {
		ID: "reviewer", Version: "1.0.0", Objective: "review a diff",
		Contract: domain.Contract{
			Goal: "give a verdict",
			OutputSchema: map[string]any{
				"type": "object", "required": []any{"verdict"},
				"properties": map[string]any{"verdict": map[string]any{"enum": []any{"approve", "request-changes"}}},
			},
			MaxRetries: 1,
		},
		Model: domain.ModelConfig{Provider: "openai", Model: "ref", Params: map[string]any{"temperature": 0}},
	},
}

var flow = &domain.Workflow{
	ID: "pr", Version: "1.0.0",
	Nodes: []domain.Node{{ID: "fetch", Worker: "source@1.0.0"}, {ID: "review", Worker: "reviewer@1.0.0"}},
	Edges: []domain.Edge{{From: "fetch", To: "review"}},
}

// record runs the workflow once per diff, as real runs would leave the
// workspace: event logs, snapshots, artifacts, and cache entries.
func record(t *testing.T, base string, f *fake, diffs ...int) {
	t.Helper()
	recordWith(t, base, f, workers, "pr", diffs...)
}

// recordWith is record with other Worker definitions and execution ids.
func recordWith(t *testing.T, base string, f *fake, workers map[string]domain.Worker, prefix string, diffs ...int) {
	t.Helper()
	exec := engine.NewWorkerExecutor(engine.MapWorkerSource(workers), registry(f))
	s := engine.New(exec, store.New(base), eventlog.New(base), cache.New(base))
	for i, d := range diffs {
		f.diff = d
		id := fmt.Sprintf("%s-%02d", prefix, i)
		// Cache off: the source Worker has no inputs, so a cache hit would
		// replay the first diff in every run.
		if _, err := s.Run(context.Background(), flow, engine.RunOptions{ExecutionID: id, Concurrency: 1, Workers: workers, Cache: engine.CacheOff}); err != nil {
			t.Fatalf("record %s: %v", id, err)
		}
	}
}

func candidates(models ...string) []domain.ModelConfig {
	var out []domain.ModelConfig
	for _, m := range models {
		out = append(out, domain.ModelConfig{Provider: "openai", Model: m})
	}
	return out
}

// tree hashes every file under dir, so a test can tell whether anything changed.
func tree(t *testing.T, dir string) string {
	t.Helper()
	h := sha256.New()
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(path)
		fmt.Fprintf(h, "%s %x\n", path, sha256.Sum256(b))
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(h.Sum(nil))
}

// TestEvaluateRecordedInvocations is REQ-ROUTE-04/05: only successful
// invocations of the named Worker are cases, each candidate sees the recorded
// input, agreement is scored with its interval, and nothing recorded changes.
func TestEvaluateRecordedInvocations(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0) // the last run repeats diff 0
	// A run whose reviewer never passes its Contract is not a case.
	broken := workers["reviewer@1.0.0"]
	broken.Model.Model = "broken"
	ws := map[string]domain.Worker{"source@1.0.0": workers["source@1.0.0"], "reviewer@1.0.0": broken}
	s := engine.New(engine.NewWorkerExecutor(engine.MapWorkerSource(ws), registry(f)), store.New(base), eventlog.New(base), cache.New(base))
	f.diff = 42
	if _, err := s.Run(context.Background(), flow, engine.RunOptions{ExecutionID: "pr-failed", Concurrency: 1, Workers: ws, Cache: engine.CacheOff}); err == nil {
		t.Fatal("the broken reviewer should fail its run")
	}
	if err := os.MkdirAll(filepath.Join(base, "cache"), 0o755); err != nil {
		t.Fatal(err)
	}

	before := map[string]string{"executions": tree(t, filepath.Join(base, "executions")), "cache": tree(t, filepath.Join(base, "cache"))}
	f.prompts = nil
	rep, err := eval.Run(context.Background(), base, registry(f), eval.Options{
		Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4o-mini"), Agree: []string{"verdict"},
	})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}

	if rep.Cases != 10 || len(rep.Rows) != 10 {
		t.Fatalf("cases = %d, rows = %d, want 10 distinct successful invocations", rep.Cases, len(rep.Rows))
	}
	if len(rep.Skipped) != 1 || rep.Skipped[0].Reason != "same input as an earlier case" {
		t.Errorf("skipped = %+v, want the repeated diff only", rep.Skipped)
	}
	for _, r := range rep.Rows {
		if r.ExecutionID == "pr-failed" || r.Reference != "openai:ref" {
			t.Errorf("unexpected case %+v", r)
		}
	}
	// Each candidate call carries exactly the recorded upstream output.
	for i, p := range f.prompts["gpt-4o-mini"] {
		if !strings.Contains(p, fmt.Sprintf(`"change-%d"`, i)) {
			t.Errorf("call %d did not carry recorded diff %d", i, i)
		}
	}

	s0 := rep.Scores[0]
	if s0.N != 10 || s0.PassRate != 1 || s0.Agreement != 0.8 {
		t.Errorf("score = %+v, want n 10, pass 100%%, agreement 80%%", s0)
	}
	if math.Abs(s0.AgreementLow-0.490) > 0.001 || math.Abs(s0.AgreementHigh-0.943) > 0.001 {
		t.Errorf("interval = %.3f–%.3f, want 0.490–0.943", s0.AgreementLow, s0.AgreementHigh)
	}

	if got := tree(t, filepath.Join(base, "executions")); got != before["executions"] {
		t.Error("evaluation changed a recorded execution")
	}
	if got := tree(t, filepath.Join(base, "cache")); got != before["cache"] {
		t.Error("evaluation changed the node cache")
	}
	log := eventlog.New(base)
	for _, r := range rep.Rows {
		if err := log.Verify(r.ExecutionID); err != nil {
			t.Errorf("chain of %s: %v", r.ExecutionID, err)
		}
	}
	if _, err := os.Stat(filepath.Join(eval.Dir(base), rep.ID+".json")); err != nil {
		t.Errorf("report not persisted: %v", err)
	}
	if out, err := store.New(base).Get(rep.Rows[0].OutputHash); err != nil || !strings.Contains(string(out), "verdict") {
		t.Errorf("candidate output not stored by hash: %v", err)
	}
}

// TestSpendCapStopsDispatch is REQ-ROUTE-06: at US$ 0.10 a call and a US$ 0.25
// cap, the third call is the last, and the report says what did not run.
func TestSpendCapStopsDispatch(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9)
	rep, err := eval.Run(context.Background(), base, registry(f), eval.Options{
		Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4.1"), Agree: []string{"verdict"}, MaxCostUSD: 0.25,
	})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if len(rep.Rows) != 3 || !rep.Partial || rep.NotRun != 7 {
		t.Errorf("rows = %d, partial = %v, notRun = %d; want 3, true, 7", len(rep.Rows), rep.Partial, rep.NotRun)
	}
	if math.Abs(rep.SpentUSD-0.30) > 1e-9 {
		t.Errorf("spent = %v, want 0.30 (the cap is passed by at most one call)", rep.SpentUSD)
	}
}

// TestRecommendationIsAProposal is REQ-ROUTE-07: the cheapest candidate whose
// agreement interval clears the threshold is proposed as a next version; when
// none does, the closest one is named with the cases it would need; a failing
// candidate is scored as Contract failures; and no Worker definition changes.
// With 10 cases, gpt-4o-mini agrees 80% (49%–94%) and gpt-4.1 100% (72%–100%).
func TestRecommendationIsAProposal(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9)
	before := tree(t, filepath.Join(base, "executions"))
	run := func(minAgree float64) *eval.Report {
		rep, err := eval.Run(context.Background(), base, registry(f), eval.Options{
			Worker: "reviewer@1.0.0", Candidates: candidates("broken", "gpt-4.1", "gpt-4o-mini"),
			Agree: []string{"verdict"}, MaxCostUSD: 5, MinAgreement: minAgree,
		})
		if err != nil {
			t.Fatalf("Run: %v", err)
		}
		return rep
	}

	rep := run(0.45)
	if want := "Proposed, not applied: reviewer@1.1.0, the same Worker on openai:gpt-4o-mini."; rep.Recommendation != want {
		t.Errorf("recommendation = %q, want %q", rep.Recommendation, want)
	}
	if b := rep.Scores[0]; b.PassRate != 0 || b.Agreement != 0 || b.N != 10 {
		t.Errorf("broken candidate = %+v, want 10 Contract failures", b)
	}
	if got := run(0.6).Recommendation; !strings.Contains(got, "openai:gpt-4.1.") {
		t.Errorf("at 60%% the recommendation = %q, want gpt-4.1, the only interval above it", got)
	}

	rep = run(0.8)
	if want := "No candidate shows 80% agreement with 95% confidence yet. openai:gpt-4.1 agrees on 100% of 10 cases; at that rate, 16 cases would show it."; rep.Recommendation != want {
		t.Errorf("recommendation = %q, want %q", rep.Recommendation, want)
	}
	for i, want := range []int{-1, 16, -1} { // broken, gpt-4.1, gpt-4o-mini (80% is not above 80%)
		if got := rep.Scores[i].CasesNeeded; got != want {
			t.Errorf("%s cases needed = %d, want %d", rep.Scores[i].Model, got, want)
		}
	}
	if got := run(0.45).Scores[2].CasesNeeded; got != 0 {
		t.Errorf("gpt-4o-mini at 45%%: cases needed = %d, want 0 (already shown)", got)
	}
	if tree(t, filepath.Join(base, "executions")) != before {
		t.Error("a recommendation changed a recorded Worker")
	}
}

// TestReferenceIsChosenNotMixed: runs answered by two models are never scored
// together. Without a reference the evaluation refuses and names both; with
// one, only its runs are cases, and an older run of the same input on the
// other model does not hide them as repeats.
func TestReferenceIsChosenNotMixed(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0, 1, 2, 3, 4) // answered by openai:ref, ids pr-*
	big := map[string]domain.Worker{"source@1.0.0": workers["source@1.0.0"], "reviewer@1.0.0": workers["reviewer@1.0.0"]}
	r := big["reviewer@1.0.0"]
	r.Model.Model = "gpt-4.1"
	big["reviewer@1.0.0"] = r
	recordWith(t, base, f, big, "big", 0, 1, 2) // the same diffs on openai:gpt-4.1, ids big-* (listed first)

	opts := eval.Options{Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4o-mini"), Agree: []string{"verdict"}}
	_, err := eval.Run(context.Background(), base, registry(f), opts)
	if !errors.Is(err, eval.ErrMixedReferences) || !strings.Contains(err.Error(), "openai:gpt-4.1, openai:ref") {
		t.Fatalf("err = %v, want ErrMixedReferences naming both models", err)
	}
	for ref, want := range map[string]int{"openai:gpt-4.1": 3, "openai:ref": 5} {
		opts.Reference = ref
		rep, err := eval.Run(context.Background(), base, registry(f), opts)
		if err != nil {
			t.Fatalf("Run(%s): %v", ref, err)
		}
		if rep.Cases != want || len(rep.Skipped) != 0 || rep.Reference != ref {
			t.Errorf("%s: cases = %d, skipped = %+v, reference = %q; want %d cases, none skipped", ref, rep.Cases, rep.Skipped, rep.Reference, want)
		}
	}
}

// cancelAt cancels the evaluation during its nth model call, as Ctrl+C would.
type cancelAt struct {
	model.Provider
	n, at  int
	cancel context.CancelFunc
}

func (c *cancelAt) Complete(ctx context.Context, msgs []model.Message, p model.Params) (model.Response, error) {
	c.n++
	if c.n == c.at {
		c.cancel()
		return model.Response{}, ctx.Err()
	}
	return c.Provider.Complete(ctx, msgs, p)
}

// TestCancelKeepsThePartialReport: a cancelled evaluation keeps what it ran
// and spent, marks the report partial and cancelled, and returns the
// cancellation.
func TestCancelKeepsThePartialReport(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	reg := model.NewRegistry()
	reg.Register("openai", &cancelAt{Provider: f, at: 4, cancel: cancel})
	rep, err := eval.Run(ctx, base, reg, eval.Options{
		Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4.1"), Agree: []string{"verdict"}, MaxCostUSD: 5,
	})
	if !errors.Is(err, context.Canceled) || rep == nil {
		t.Fatalf("err = %v, report = %v; want the cancellation and a report", err, rep)
	}
	if len(rep.Rows) != 3 || rep.NotRun != 7 || !rep.Partial || !rep.Cancelled || math.Abs(rep.SpentUSD-0.30) > 1e-9 {
		t.Errorf("rows = %d, notRun = %d, partial = %v, cancelled = %v, spent = %v; want 3, 7, true, true, 0.30",
			len(rep.Rows), rep.NotRun, rep.Partial, rep.Cancelled, rep.SpentUSD)
	}
	if _, err := os.Stat(filepath.Join(eval.Dir(base), rep.ID+".json")); err != nil {
		t.Errorf("partial report not kept: %v", err)
	}
}

func TestWilson(t *testing.T) {
	for _, c := range []struct {
		k, n      int
		low, high float64
	}{{8, 10, 0.490, 0.943}, {0, 10, 0, 0.278}, {10, 10, 0.722, 1}, {0, 0, 0, 0}} {
		low, high := eval.Wilson(c.k, c.n)
		if math.Abs(low-c.low) > 0.001 || math.Abs(high-c.high) > 0.001 {
			t.Errorf("Wilson(%d, %d) = %.3f–%.3f, want %.3f–%.3f", c.k, c.n, low, high, c.low, c.high)
		}
	}
}

// TestExecutionFilter: naming executions keeps only their cases, records the
// filter in the report, and an execution without the Worker is an error.
func TestExecutionFilter(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 0, 1, 2, 3, 4) // ids pr-00..pr-04
	opts := eval.Options{Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4o-mini"), Agree: []string{"verdict"},
		Executions: []string{"pr-01", "pr-03"}}
	rep, err := eval.Run(context.Background(), base, registry(f), opts)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, r := range rep.Rows {
		ids = append(ids, r.ExecutionID)
	}
	if rep.Cases != 2 || strings.Join(ids, ",") != "pr-01,pr-03" || strings.Join(rep.Executions, ",") != "pr-01,pr-03" {
		t.Errorf("cases = %d, rows = %v, executions = %v; want pr-01 and pr-03 only, recorded in the report", rep.Cases, ids, rep.Executions)
	}
	opts.Executions = []string{"pr-01", "nope"}
	if _, err := eval.Run(context.Background(), base, registry(f), opts); err == nil || !strings.Contains(err.Error(), "nope") {
		t.Errorf("err = %v, want an error naming the unknown execution", err)
	}
}

// TestCasesKeepWhatTheStepSaw: a person who edits an earlier step's output
// while approving a write (ADR 0026) changes that output after later steps
// already read it. Those steps are still judged on what they read.
func TestCasesKeepWhatTheStepSaw(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 2)
	edited, err := store.New(base).Put([]byte(`{"diff":"change-3"}`))
	if err != nil {
		t.Fatal(err)
	}
	if err := eventlog.New(base).Append("pr-00", domain.Event{Type: domain.ArtifactCreated, ExecutionID: "pr-00", NodeID: "fetch",
		Payload: map[string]any{"hash": edited, "type": "json"}}); err != nil {
		t.Fatal(err)
	}
	rep, err := eval.Run(context.Background(), base, registry(f), eval.Options{
		Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4o-mini"), Agree: []string{"verdict"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if rep.Cases != 1 || len(rep.Skipped) != 0 {
		t.Fatalf("cases = %d, skipped = %+v; want the one case, with its own input", rep.Cases, rep.Skipped)
	}
}

// TestCasesKeepTheInputsTheStepRead: REQ-INPUT-06. A step that read a workflow
// input is judged with that input, and a dataset can show it.
func TestCasesKeepTheInputsTheStepRead(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	wf := *flow
	wf.Inputs = []domain.InputDecl{{Name: "question"}}
	wf.Nodes = slices.Clone(flow.Nodes)
	wf.Nodes[1].ContextPolicy = &domain.ContextPolicy{Mode: domain.ContextParentOnly, Params: &domain.ContextPolicyParams{Inputs: []string{"question"}}}
	st := store.New(base)
	s := engine.New(engine.NewWorkerExecutor(engine.MapWorkerSource(workers), registry(f)), st, eventlog.New(base), cache.New(base))
	for i, q := range []string{"is it safe?", "is it fast?"} {
		if _, err := s.Run(context.Background(), &wf, engine.RunOptions{ExecutionID: fmt.Sprintf("ask-%d", i), Workers: workers, Inputs: map[string]string{"question": q}}); err != nil {
			t.Fatal(err)
		}
	}
	rep, err := eval.Run(context.Background(), base, registry(f), eval.Options{
		Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4o-mini"), Agree: []string{"verdict"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if rep.Cases != 2 || len(rep.Skipped) != 0 || rep.Scores[0].Errors != 0 {
		t.Fatalf("cases = %d, skipped = %+v, scores = %+v; want one case per question", rep.Cases, rep.Skipped, rep.Scores)
	}
	if err := eval.CreateDataset(base, eval.Dataset{ID: "q", Worker: "reviewer@1.0.0"}); err != nil {
		t.Fatal(err)
	}
	examples, err := eval.Examples(base, "q")
	if err != nil || len(examples) != 2 {
		t.Fatalf("examples = %d, %v; want 2", len(examples), err)
	}
	for _, ex := range examples {
		if len(ex.InputHashes) != 2 {
			t.Errorf("input hashes = %v, want the question and the diff", ex.InputHashes)
		}
		for _, h := range ex.InputHashes {
			if _, err := st.Get(h); err != nil {
				t.Errorf("an input the step read cannot be opened: %v", err)
			}
		}
	}
}

// TestSourcesProgressAndValues: Sources lists what Run would compare, Progress
// reports each call, and every row carries the compared values side by side.
func TestSourcesProgressAndValues(t *testing.T) {
	base := t.TempDir()
	f := &fake{}
	record(t, base, f, 8, 9, 8) // the third run repeats diff 8
	srcs, err := eval.Sources(base)
	if err != nil {
		t.Fatal(err)
	}
	var rv *eval.Source
	for i := range srcs {
		if srcs[i].Worker == "reviewer@1.0.0" {
			rv = &srcs[i]
		}
	}
	if rv == nil || rv.Invocations != 3 || rv.Inputs != 2 || strings.Join(rv.References, ",") != "openai:ref" || strings.Join(rv.Fields, ",") != "verdict" {
		t.Fatalf("sources = %+v, want reviewer@1.0.0 with 3 invocations, 2 inputs, openai:ref, verdict", srcs)
	}

	var seen []eval.Progress
	rep, err := eval.Run(context.Background(), base, registry(f), eval.Options{
		Worker: "reviewer@1.0.0", Candidates: candidates("gpt-4o-mini"), Agree: []string{"verdict"},
		Progress: func(p eval.Progress) { seen = append(seen, p) },
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(seen) != 2 || seen[1].Done != 2 || seen[1].Total != 2 {
		t.Fatalf("progress = %+v, want 1/2 then 2/2", seen)
	}
	// gpt-4o-mini flips diffs 8 and 9: the values show the disagreement.
	r := rep.Rows[0]
	if r.Agree || fmt.Sprint(r.ReferenceValues) != "[approve]" || fmt.Sprint(r.Values) != "[request-changes]" {
		t.Errorf("row 0 = agree %v, reference %v, candidate %v; want a disagreement approve vs request-changes", r.Agree, r.ReferenceValues, r.Values)
	}
}

// A step tested alone is neither a case nor a source (REQ-CTRL-10).
func TestStepTestsAreNotCases(t *testing.T) {
	base := t.TempDir()
	f := &fake{diff: 7}
	s := engine.New(engine.NewWorkerExecutor(engine.MapWorkerSource(workers), registry(f)), store.New(base), eventlog.New(base), cache.New(base))
	wf, test, _, err := s.StepTest(flow, "fetch", "", workers)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "test", Workers: workers, StepTest: test}); err != nil {
		t.Fatal(err)
	}
	if srcs, err := eval.Sources(base); err != nil || len(srcs) != 0 {
		t.Errorf("sources = %+v, err = %v", srcs, err)
	}
	rep, err := eval.Run(context.Background(), base, registry(f), eval.Options{Worker: "source@1.0.0", Candidates: candidates("gpt-4o-mini"), Agree: []string{"change"}})
	if err != nil || rep.Cases != 0 {
		t.Errorf("an evaluation used a step test: %+v, err = %v", rep, err)
	}
}
