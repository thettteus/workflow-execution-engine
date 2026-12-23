package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/cache"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/store"
)

// evalModels plays every model: "src" emits the run's diff number, "ref"
// approves even diffs, "cand" approves every diff, and "slow" waits for
// cancellation.
type evalModels struct{ diff int }

var evalDiff = regexp.MustCompile(`change-(\d+)`)

func (m *evalModels) Complete(ctx context.Context, msgs []model.Message, p model.Params) (model.Response, error) {
	var prompt strings.Builder
	for _, msg := range msgs {
		prompt.WriteString(msg.Content)
	}
	switch p.Model {
	case "src":
		return model.Response{Content: fmt.Sprintf(`{"diff":"change-%d"}`, m.diff)}, nil
	case "slow":
		<-ctx.Done()
		return model.Response{}, ctx.Err()
	}
	n := 0
	if g := evalDiff.FindStringSubmatch(prompt.String()); g != nil {
		if _, err := fmt.Sscan(g[1], &n); err != nil {
			return model.Response{}, fmt.Errorf("parse evaluation test input: %w", err)
		}
	}
	verdict := "request-changes"
	if p.Model == "cand" || n%2 == 0 {
		verdict = "approve"
	}
	return model.Response{Content: fmt.Sprintf(`{"verdict":%q}`, verdict), InputTokens: 100}, nil
}

func recordEvalRuns(t *testing.T, ws string, m *evalModels, diffs ...int) {
	t.Helper()
	workers := map[string]domain.Worker{
		"source@1.0.0": {ID: "source", Version: "1.0.0", Objective: "fetch",
			Contract: domain.Contract{Goal: "emit", OutputSchema: map[string]any{"type": "object"}},
			Model:    domain.ModelConfig{Provider: "openai", Model: "src"}},
		"reviewer@1.0.0": {ID: "reviewer", Version: "1.0.0", Objective: "review",
			Contract: domain.Contract{Goal: "verdict", MaxRetries: 1, OutputSchema: map[string]any{
				"type": "object", "required": []any{"verdict"},
				"properties": map[string]any{"verdict": map[string]any{"enum": []any{"approve", "request-changes"}}}}},
			Model: domain.ModelConfig{Provider: "openai", Model: "ref"}},
	}
	flow := &domain.Workflow{ID: "pr", Version: "1.0.0",
		Nodes: []domain.Node{{ID: "fetch", Worker: "source@1.0.0"}, {ID: "review", Worker: "reviewer@1.0.0"}},
		Edges: []domain.Edge{{From: "fetch", To: "review"}}}
	reg := model.NewRegistry()
	reg.Register("openai", m)
	s := engine.New(engine.NewWorkerExecutor(engine.MapWorkerSource(workers), reg), store.New(ws), eventlog.New(ws), cache.New(ws))
	for i, d := range diffs {
		m.diff = d
		if _, err := s.Run(context.Background(), flow, engine.RunOptions{ExecutionID: fmt.Sprintf("pr-%02d", i), Concurrency: 1, Workers: workers, Cache: engine.CacheOff}); err != nil {
			t.Fatal(err)
		}
	}
}

func evalServer(t *testing.T, ws string, m *evalModels) *httptest.Server {
	t.Helper()
	s := New(Config{Workspace: ws, EvalProviders: func(context.Context, []domain.ModelConfig) (*model.Registry, error) {
		reg := model.NewRegistry()
		reg.Register("openai", m)
		return reg, nil
	}})
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(ts.Close)
	return ts
}

func call(t *testing.T, method, url string, body any, out any) int {
	t.Helper()
	var r *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	} else {
		r = bytes.NewReader(nil)
	}
	req, _ := http.NewRequest(method, url, r)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil && res.StatusCode < 300 {
		if err := json.NewDecoder(res.Body).Decode(out); err != nil {
			t.Fatal(err)
		}
	}
	return res.StatusCode
}

func waitJob(t *testing.T, url, id string) EvalJob {
	t.Helper()
	for i := 0; i < 200; i++ {
		var j EvalJob
		call(t, "GET", url+"/api/evals/jobs/"+id, nil, &j)
		if j.State != EvalRunning {
			return j
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("job %s still running", id)
	return EvalJob{}
}

// TestEvalJobFromTheWorkspace is REQ-ROUTE-13: the workspace lists what it can
// evaluate, starts a capped job on the same evaluator, follows it to a saved
// report, and lists it in the history.
func TestEvalJobFromTheWorkspace(t *testing.T) {
	ws := t.TempDir()
	m := &evalModels{}
	recordEvalRuns(t, ws, m, 0, 1, 2, 3)
	ts := evalServer(t, ws, m)

	var srcs []eval.Source
	call(t, "GET", ts.URL+"/api/evals/sources", nil, &srcs)
	if len(srcs) != 2 || srcs[0].Worker != "reviewer@1.0.0" || srcs[0].Objective != "review" || fmt.Sprint(srcs[0].Comparable) != "[verdict]" || fmt.Sprint(srcs[0].Steps) != "[pr / review]" {
		t.Fatalf("sources = %+v, want reviewer@1.0.0 with its objective and step", srcs)
	}

	if code := call(t, "POST", ts.URL+"/api/evals", EvalRequest{Worker: "reviewer@1.0.0", Candidates: []string{"openai:cand"}}, nil); code != http.StatusBadRequest {
		t.Errorf("start without fields or cap = %d, want 400", code)
	}
	var job EvalJob
	req := EvalRequest{Worker: "reviewer@1.0.0", Candidates: []string{"openai:cand"}, Agree: []string{"verdict"}, MaxCostUSD: 0.5}
	if code := call(t, "POST", ts.URL+"/api/evals", req, &job); code != http.StatusAccepted {
		t.Fatalf("start = %d, want 202", code)
	}
	job = waitJob(t, ts.URL, job.ID)
	// cand approves everything: it agrees on the even diffs only.
	if job.State != EvalDone || job.Done != 4 || job.Total != 4 || len(job.Rows) != 4 || job.ReportID == "" {
		t.Fatalf("job = %+v, want done with 4 rows and a report", job)
	}
	var rep eval.Report
	if code := call(t, "GET", ts.URL+"/api/evals/reports/"+job.ReportID, nil, &rep); code != http.StatusOK || rep.Scores[0].Agreement != 0.5 {
		t.Errorf("report = %d %+v, want agreement 50%%", code, rep.Scores)
	}
	var list struct {
		Jobs    []EvalJob           `json:"jobs"`
		Reports []EvalReportSummary `json:"reports"`
	}
	call(t, "GET", ts.URL+"/api/evals", nil, &list)
	if len(list.Jobs) != 1 || len(list.Reports) != 1 || list.Reports[0].ID != job.ReportID {
		t.Errorf("history = %+v, want the job and its report", list)
	}
	if r := list.Reports[0].Results; len(r) != 1 || r[0].Candidate != "openai:cand" || r[0].Cases != 4 || r[0].Agreed != 2 {
		t.Errorf("results = %+v, want openai:cand agreeing on 2 of 4", r)
	} else if sc := rep.Scores[0]; r[0].AgreementLow != sc.AgreementLow || r[0].AgreementHigh != sc.AgreementHigh || r[0].MeanCostUSD != sc.MeanCostUSD || sc.AgreementHigh <= 0.5 || list.Reports[0].MinAgreement != rep.MinAgreement {
		t.Errorf("results = %+v, want the report's interval, cost and threshold %+v", r, sc)
	}
	var withRuns struct {
		Runs    map[string]any `json:"runs"`
		Outputs map[string]any `json:"outputs"`
		Rows    []eval.Row     `json:"rows"`
	}
	call(t, "GET", ts.URL+"/api/evals/reports/"+job.ReportID, nil, &withRuns)
	if _, ok := withRuns.Runs["pr-00"]; !ok || len(withRuns.Runs) != 4 {
		t.Errorf("runs = %v, want the inputs of each case's recorded run", withRuns.Runs)
	}
	// Both full answers of a case: the reference's and the candidate's.
	row := withRuns.Rows[0]
	if fmt.Sprint(withRuns.Outputs[row.ReferenceHash]) == "<nil>" || fmt.Sprint(withRuns.Outputs[row.OutputHash]) != "map[verdict:approve]" {
		t.Errorf("outputs = %v, want both answers of %s", withRuns.Outputs, row.ExecutionID)
	}
	annotation := eval.LabeledAnnotation{
		ExecutionID: row.ExecutionID, Node: row.Node, Group: "pr-review", Cohort: "test",
		Expected: "A", Source: "human", Reason: "The recorded diff is correct.",
		Observed: map[string]string{"openai:cand": "A"},
	}
	var annotations []eval.LabeledAnnotation
	if code := call(t, "PUT", ts.URL+"/api/evals/reports/"+job.ReportID+"/annotations", annotation, &annotations); code != http.StatusOK || len(annotations) != 1 {
		t.Fatalf("save annotation = %d %+v, want one persisted label", code, annotations)
	}
	var labeled map[string]any
	if code := call(t, "GET", ts.URL+"/api/evals/reports/"+job.ReportID, nil, &labeled); code != http.StatusOK {
		t.Fatalf("reload labeled report = %d", code)
	}
	if got, ok := labeled["annotations"].([]any); !ok || len(got) != 1 {
		t.Fatalf("report annotations = %#v, want one label", labeled["annotations"])
	}
	downloadURL := ts.URL + "/api/evals/reports/" + job.ReportID + "/labeled"
	var download struct {
		Cases []struct {
			Expected string `json:"expected"`
		} `json:"cases"`
	}
	if code := call(t, "GET", downloadURL, nil, &download); code != http.StatusOK ||
		len(download.Cases) != 1 || download.Cases[0].Expected != "A" {
		t.Fatalf("download after UI-only save = %d %+v, want the saved A label", code, download)
	}
	if err := eval.ExportSavedLabeledReport(ws, job.ReportID, "test-rubric-v1", ""); err != nil {
		t.Fatal(err)
	}
	annotation.Expected = "B"
	call(t, "PUT", ts.URL+"/api/evals/reports/"+job.ReportID+"/annotations", annotation, nil)
	if code := call(t, "GET", downloadURL, nil, &download); code != http.StatusOK ||
		len(download.Cases) != 1 || download.Cases[0].Expected != "B" {
		t.Fatalf("download with an older export = %d %+v, want the current B label", code, download)
	}
	annotation.ExecutionID = "not-in-report"
	if code := call(t, "PUT", ts.URL+"/api/evals/reports/"+job.ReportID+"/annotations", annotation, nil); code != http.StatusBadRequest {
		t.Errorf("label for a case outside the report = %d, want 400", code)
	}
	if code := call(t, "GET", ts.URL+"/api/evals/reports/..%2Fsettings", nil, nil); code != http.StatusNotFound {
		t.Errorf("path outside the reports = %d, want 404", code)
	}
}

// TestEvalJobCancelAndInterruption: a running job blocks a second one, cancels
// into a kept partial report, and a job a stopped process left running reads
// as interrupted with its accounted spend.
func TestEvalJobCancelAndInterruption(t *testing.T) {
	ws := t.TempDir()
	m := &evalModels{}
	recordEvalRuns(t, ws, m, 0, 1)
	ts := evalServer(t, ws, m)

	var job EvalJob
	req := EvalRequest{Worker: "reviewer@1.0.0", Candidates: []string{"openai:slow"}, Agree: []string{"verdict"}, MaxCostUSD: 0.5}
	if code := call(t, "POST", ts.URL+"/api/evals", req, &job); code != http.StatusAccepted {
		t.Fatalf("start = %d", code)
	}
	if code := call(t, "POST", ts.URL+"/api/evals", req, nil); code != http.StatusConflict {
		t.Errorf("second start = %d, want 409 while one runs", code)
	}
	if code := call(t, "POST", ts.URL+"/api/evals/jobs/"+job.ID+"/cancel", nil, nil); code != http.StatusNoContent {
		t.Fatalf("cancel = %d", code)
	}
	job = waitJob(t, ts.URL, job.ID)
	if job.State != EvalCancelled || job.ReportID == "" {
		t.Errorf("job = %+v, want cancelled with a kept report", job)
	}

	stale := EvalJob{ID: "eval-stale", State: EvalRunning, StartedAt: "2026-01-01T00:00:00Z", SpentUSD: 0.02, Done: 1, Total: 4, Rows: []eval.Row{{ExecutionID: "pr-00"}}}
	b, _ := json.Marshal(stale)
	if err := os.WriteFile(filepath.Join(ws, "evaluations", "jobs", "eval-stale.json"), b, 0o644); err != nil {
		t.Fatal(err)
	}
	var got EvalJob
	call(t, "GET", ts.URL+"/api/evals/jobs/eval-stale", nil, &got)
	if got.State != EvalInterrupted || got.SpentUSD != 0.02 || len(got.Rows) != 1 {
		t.Errorf("stale job = %+v, want interrupted with its spend and row", got)
	}

	ro := httptest.NewServer(New(Config{Workspace: ws}).Handler())
	defer ro.Close()
	if code := call(t, "POST", ro.URL+"/api/evals", req, nil); code != http.StatusNotImplemented {
		t.Errorf("start on a server without providers = %d, want 501", code)
	}
}
