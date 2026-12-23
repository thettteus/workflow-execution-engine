package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/model"
)

// EvalProviders builds the model registry an evaluation calls, after checking
// that each candidate is reachable (a local server must be running). It is the
// same provider path `wee eval` uses (REQ-ROUTE-13).
type EvalProviders func(ctx context.Context, candidates []domain.ModelConfig) (*model.Registry, error)

// Evaluation job states. A job found "running" on disk without a live
// goroutine belonged to a stopped process and reads as interrupted.
const (
	EvalRunning     = "running"
	EvalDone        = "done"
	EvalPartial     = "partial"
	EvalCancelled   = "cancelled"
	EvalInterrupted = "interrupted"
	EvalFailed      = "failed"
)

// EvalRequest starts an evaluation: the fields of `wee eval`.
type EvalRequest struct {
	Worker       string   `json:"worker"`
	Reference    string   `json:"reference,omitempty"`
	Candidates   []string `json:"candidates"` // provider:model
	Agree        []string `json:"agree"`
	Executions   []string `json:"executions,omitempty"`
	MaxCostUSD   float64  `json:"maxCostUsd"`
	MinPassRate  float64  `json:"minPassRate,omitempty"`
	MinAgreement float64  `json:"minAgreement,omitempty"`
}

// EvalJob is an evaluation started from the workspace. It is persisted after
// every call, so a restart keeps its accounted spend and observed rows.
type EvalJob struct {
	ID         string      `json:"id"`
	State      string      `json:"state"`
	Request    EvalRequest `json:"request"`
	StartedAt  string      `json:"startedAt"`
	FinishedAt string      `json:"finishedAt,omitempty"`
	Done       int         `json:"done"`
	Total      int         `json:"total"`
	SpentUSD   float64     `json:"spentUsd"`
	Rows       []eval.Row  `json:"rows"`
	ReportID   string      `json:"reportId,omitempty"`
	Error      string      `json:"error,omitempty"`
}

// EvalReportSummary is one saved report in the evaluation history.
type EvalReportSummary struct {
	ID               string              `json:"id"`
	Worker           string              `json:"worker"`
	CreatedAt        string              `json:"createdAt"`
	Reference        string              `json:"reference"`
	Candidates       []string            `json:"candidates"`
	Results          []EvalResultSummary `json:"results"`
	Cases            int                 `json:"cases"`
	SpentUSD         float64             `json:"spentUsd"`
	ReferenceCostUSD float64             `json:"referenceCostUsd,omitempty"`
	ReviewedCases    int                 `json:"reviewedCases,omitempty"`
	MaxCostUSD       float64             `json:"maxCostUsd"`
	Partial          bool                `json:"partial"`
	Cancelled        bool                `json:"cancelled,omitempty"`
	MinAgreement     float64             `json:"minAgreement"`
	Recommendation   string              `json:"recommendation"`
}

// EvalResultSummary is one candidate's outcome in a saved report: how many of
// its cases reached a Contract decision, how many matched the reference with
// the 95% interval around that share, and what a case took.
type EvalResultSummary struct {
	Candidate     string  `json:"candidate"`
	Cases         int     `json:"cases"`
	Agreed        int     `json:"agreed"`
	AgreementLow  float64 `json:"agreementLow"`
	AgreementHigh float64 `json:"agreementHigh"`
	MeanLatencyMs float64 `json:"meanLatencyMs"`
	MeanCostUSD   float64 `json:"meanCostUsd"`
}

// evalJobs tracks the job this process is running; at most one runs at a
// time, so two evaluations never spend at once.
type evalJobs struct {
	mu      sync.Mutex
	running *EvalJob
	cancel  context.CancelFunc
}

var safeID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

func (s *Server) evalJobsDir() string { return filepath.Join(eval.Dir(s.workspace), "jobs") }

func (s *Server) handleEvalSources(w http.ResponseWriter, _ *http.Request) {
	srcs, err := eval.Sources(s.workspace)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, srcs)
}

func (s *Server) handleEvalList(w http.ResponseWriter, _ *http.Request) {
	jobs, err := s.loadEvalJobs()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	reports, err := s.loadEvalReports()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	for i := range jobs {
		jobs[i].Rows = nil // the list stays small; GET a job for its rows
	}
	writeJSON(w, http.StatusOK, map[string]any{"jobs": jobs, "reports": reports})
}

func (s *Server) handleEvalStart(w http.ResponseWriter, r *http.Request) {
	if s.evalProviders == nil {
		http.Error(w, "this server cannot run evaluations", http.StatusNotImplemented)
		return
	}
	var req EvalRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	opts, err := evalOptions(req)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	reg, err := s.evalProviders(r.Context(), opts.Candidates)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	s.evals.mu.Lock()
	if s.evals.running != nil {
		s.evals.mu.Unlock()
		http.Error(w, "an evaluation is already running: "+s.evals.running.ID, http.StatusConflict)
		return
	}
	job := &EvalJob{ID: newEvalJobID(), State: EvalRunning, Request: req, StartedAt: time.Now().UTC().Format(time.RFC3339), Rows: []eval.Row{}}
	if err := s.saveEvalJob(job); err != nil {
		s.evals.mu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.evals.running, s.evals.cancel = job, cancel
	snapshot := *job
	s.evals.mu.Unlock()

	opts.Progress = func(p eval.Progress) {
		s.evals.mu.Lock()
		defer s.evals.mu.Unlock()
		job.Done, job.Total, job.SpentUSD = p.Done, p.Total, p.SpentUSD
		job.Rows = append(job.Rows, p.Row)
		_ = s.saveEvalJob(job) // best effort: the final save below reports errors
	}
	go s.runEvalJob(ctx, cancel, job, reg, opts)
	writeJSON(w, http.StatusAccepted, snapshot)
}

func (s *Server) runEvalJob(ctx context.Context, cancel context.CancelFunc, job *EvalJob, reg *model.Registry, opts eval.Options) {
	defer cancel()
	rep, err := eval.Run(ctx, s.workspace, reg, opts)
	s.evals.mu.Lock()
	defer s.evals.mu.Unlock()
	job.FinishedAt = time.Now().UTC().Format(time.RFC3339)
	switch {
	case rep == nil:
		job.State, job.Error = EvalFailed, err.Error()
	default:
		job.ReportID, job.SpentUSD, job.Rows = rep.ID, rep.SpentUSD, rep.Rows
		job.Done, job.Total = len(rep.Rows), len(rep.Rows)+rep.NotRun
		switch {
		case rep.Cancelled:
			job.State = EvalCancelled
		case rep.Partial:
			job.State = EvalPartial
		default:
			job.State = EvalDone
		}
	}
	_ = s.saveEvalJob(job)
	s.evals.running, s.evals.cancel = nil, nil
}

func (s *Server) handleEvalJob(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !safeID.MatchString(id) {
		http.Error(w, "unknown evaluation", http.StatusNotFound)
		return
	}
	jobs, err := s.loadEvalJobs()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	for _, j := range jobs {
		if j.ID == id {
			writeJSON(w, http.StatusOK, j)
			return
		}
	}
	http.Error(w, "unknown evaluation", http.StatusNotFound)
}

func (s *Server) handleEvalCancel(w http.ResponseWriter, r *http.Request) {
	s.evals.mu.Lock()
	defer s.evals.mu.Unlock()
	if s.evals.running == nil || s.evals.running.ID != r.PathValue("id") {
		http.Error(w, "this evaluation is not running", http.StatusConflict)
		return
	}
	s.evals.cancel()
	w.WriteHeader(http.StatusNoContent)
}

// handleEvalReport serves a saved report as kept on disk; it calls no model.
func (s *Server) handleEvalReport(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !safeID.MatchString(id) {
		http.Error(w, "unknown report", http.StatusNotFound)
		return
	}
	b, err := os.ReadFile(filepath.Join(eval.Dir(s.workspace), id+".json"))
	if errors.Is(err, fs.ErrNotExist) {
		http.Error(w, "unknown report", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	// Each case's run inputs (such as a pull request URL) let a reader tell
	// cases apart; the report file itself stays as eval wrote it.
	var rep map[string]any
	if err := json.Unmarshal(b, &rep); err != nil {
		http.Error(w, "report is not valid JSON", http.StatusInternalServerError)
		return
	}
	runs := map[string]map[string]any{}
	rows, _ := rep["rows"].([]any)
	for _, r := range rows {
		id, _ := r.(map[string]any)["executionId"].(string)
		if _, seen := runs[id]; seen || id == "" {
			continue
		}
		var snap struct {
			Inputs map[string]any `json:"inputs"`
		}
		if s.log.ReadSnapshot(id, &snap) == nil {
			runs[id] = snap.Inputs
		}
	}
	rep["runs"] = runs
	// Both full answers of each case, by artifact hash, so a reader sees what
	// each model said and not only the compared fields.
	outputs := map[string]any{}
	for _, r := range rows {
		row, _ := r.(map[string]any)
		for _, k := range []string{"referenceHash", "outputHash"} {
			h, _ := row[k].(string)
			if _, seen := outputs[h]; seen || h == "" {
				continue
			}
			var out any
			if b, err := s.store.Get(h); err == nil && json.Unmarshal(b, &out) == nil {
				outputs[h] = out
			}
		}
	}
	rep["outputs"] = outputs
	annotations, err := eval.LoadAnnotations(s.workspace, id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	rep["annotations"] = annotations
	writeJSON(w, http.StatusOK, rep)
}

func (s *Server) handleEvalAnnotations(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !safeID.MatchString(id) {
		http.Error(w, "unknown report", http.StatusNotFound)
		return
	}
	annotations, err := eval.LoadAnnotations(s.workspace, id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, annotations)
}

func (s *Server) handleEvalLabeledReport(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !safeID.MatchString(id) {
		http.Error(w, "unknown report", http.StatusNotFound)
		return
	}
	filename := id + ".labeled.json"
	previous, readErr := os.ReadFile(filepath.Join(eval.Dir(s.workspace), filename))
	rubric := struct {
		Version string `json:"rubricVersion"`
	}{}
	_ = json.Unmarshal(previous, &rubric)
	if strings.TrimSpace(rubric.Version) == "" {
		rubric.Version = "pr-review-verdict-v1"
	}
	var body bytes.Buffer
	err := eval.WriteSavedLabeledReport(&body, s.workspace, id, rubric.Version)
	switch {
	case errors.Is(err, eval.ErrNoSavedAnnotations) && readErr == nil:
		// Preserve exports originally created from an explicit annotation cohort.
		body.Write(previous)
	case errors.Is(err, eval.ErrNoSavedAnnotations) || errors.Is(err, fs.ErrNotExist):
		http.Error(w, "labeled report has no independent annotations yet", http.StatusNotFound)
		return
	case err != nil:
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body.Bytes())
}

func (s *Server) handleSaveEvalAnnotation(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !safeID.MatchString(id) {
		http.Error(w, "unknown report", http.StatusNotFound)
		return
	}
	var annotation eval.LabeledAnnotation
	if err := json.NewDecoder(r.Body).Decode(&annotation); err != nil {
		http.Error(w, "invalid annotation", http.StatusBadRequest)
		return
	}
	annotations, err := eval.SaveAnnotation(s.workspace, id, annotation)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, annotations)
}

func evalOptions(req EvalRequest) (eval.Options, error) {
	if strings.TrimSpace(req.Worker) == "" {
		return eval.Options{}, errors.New("choose the AI step to evaluate")
	}
	if len(req.Candidates) == 0 {
		return eval.Options{}, errors.New("add at least one candidate model")
	}
	if len(req.Agree) == 0 {
		return eval.Options{}, errors.New("choose at least one output field to compare")
	}
	if req.MaxCostUSD <= 0 {
		return eval.Options{}, errors.New("set a spend cap above zero")
	}
	var cands []domain.ModelConfig
	for _, c := range req.Candidates {
		provider, name, ok := strings.Cut(strings.TrimSpace(c), ":")
		if !ok || provider == "" || name == "" {
			return eval.Options{}, fmt.Errorf("candidate %q: write it as provider:model, for example openai:gpt-4o-mini", c)
		}
		cands = append(cands, domain.ModelConfig{Provider: provider, Model: name})
	}
	return eval.Options{
		Worker: req.Worker, Reference: req.Reference, Executions: req.Executions,
		Candidates: cands, Agree: req.Agree, MaxCostUSD: req.MaxCostUSD,
		MinPassRate: req.MinPassRate, MinAgreement: req.MinAgreement,
	}, nil
}

// loadEvalJobs reads every job, newest first. The running job comes from
// memory; any other job still marked running was cut off by a stop.
func (s *Server) loadEvalJobs() ([]EvalJob, error) {
	entries, err := os.ReadDir(s.evalJobsDir())
	if errors.Is(err, fs.ErrNotExist) {
		return []EvalJob{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("server: list evaluations: %w", err)
	}
	s.evals.mu.Lock()
	defer s.evals.mu.Unlock()
	jobs := []EvalJob{}
	for _, e := range entries {
		if e.IsDir() || filepath.Ext(e.Name()) != ".json" {
			continue
		}
		var j EvalJob
		b, err := os.ReadFile(filepath.Join(s.evalJobsDir(), e.Name()))
		if err != nil || json.Unmarshal(b, &j) != nil {
			continue
		}
		if s.evals.running != nil && s.evals.running.ID == j.ID {
			j = *s.evals.running
			j.Rows = append([]eval.Row(nil), j.Rows...)
		} else if j.State == EvalRunning {
			j.State = EvalInterrupted
		}
		jobs = append(jobs, j)
	}
	sort.Slice(jobs, func(a, b int) bool { return jobs[a].StartedAt > jobs[b].StartedAt })
	return jobs, nil
}

func (s *Server) loadEvalReports() ([]EvalReportSummary, error) {
	entries, err := os.ReadDir(eval.Dir(s.workspace))
	if errors.Is(err, fs.ErrNotExist) {
		return []EvalReportSummary{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("server: list evaluation reports: %w", err)
	}
	out := []EvalReportSummary{}
	for _, e := range entries {
		if e.IsDir() || filepath.Ext(e.Name()) != ".json" {
			continue
		}
		var rep eval.Report
		b, err := os.ReadFile(filepath.Join(eval.Dir(s.workspace), e.Name()))
		if err != nil || json.Unmarshal(b, &rep) != nil || rep.ID == "" {
			continue
		}
		// Reports saved before the reference was recorded name it only per row.
		if rep.Reference == "" && len(rep.Rows) > 0 {
			rep.Reference = rep.Rows[0].Reference
		}
		cands, results := []string{}, []EvalResultSummary{}
		for _, sc := range rep.Scores {
			name := sc.Provider + ":" + sc.Model
			cands = append(cands, name)
			agreed := 0
			for _, row := range rep.Rows {
				if row.Agree && row.Provider+":"+row.Model == name {
					agreed++
				}
			}
			results = append(results, EvalResultSummary{Candidate: name, Cases: sc.N, Agreed: agreed,
				AgreementLow: sc.AgreementLow, AgreementHigh: sc.AgreementHigh, MeanLatencyMs: sc.MeanLatencyMs, MeanCostUSD: sc.MeanCostUSD})
		}
		annotations, _ := eval.LoadAnnotations(s.workspace, rep.ID)
		out = append(out, EvalReportSummary{ID: rep.ID, Worker: rep.Worker, CreatedAt: rep.CreatedAt, Reference: rep.Reference,
			Candidates: cands, Results: results, Cases: rep.Cases, SpentUSD: rep.SpentUSD, ReferenceCostUSD: rep.ReferenceCostUSD, MaxCostUSD: rep.MaxCostUSD,
			ReviewedCases: len(annotations), Partial: rep.Partial, Cancelled: rep.Cancelled, MinAgreement: rep.MinAgreement, Recommendation: rep.Recommendation})
	}
	sort.Slice(out, func(a, b int) bool { return out[a].CreatedAt > out[b].CreatedAt })
	return out, nil
}

// saveEvalJob persists job; the caller holds s.evals.mu or owns job alone.
func (s *Server) saveEvalJob(job *EvalJob) error {
	if err := os.MkdirAll(s.evalJobsDir(), 0o755); err != nil {
		return fmt.Errorf("server: save evaluation: %w", err)
	}
	b, err := json.MarshalIndent(job, "", "  ")
	if err != nil {
		return err
	}
	return atomicWrite(filepath.Join(s.evalJobsDir(), job.ID+".json"), append(b, '\n'))
}

func newEvalJobID() string {
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	return "eval-" + time.Now().UTC().Format("20060102T150405") + "-" + hex.EncodeToString(b)
}
