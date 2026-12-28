package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/replay"
)

// runRegistry maps an in-flight execution id to the cancel func of the context
// its Scheduler runs under. It is the server's only mutable engine-adjacent
// state (ADR 0012): authoritative for *liveness* — "is this process running
// this execution right now" — never for history, which is always the log.
type runRegistry struct {
	mu   sync.Mutex
	runs map[string]context.CancelFunc
}

func newRunRegistry() *runRegistry { return &runRegistry{runs: make(map[string]context.CancelFunc)} }

func (r *runRegistry) add(id string, cancel context.CancelFunc) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.runs[id] = cancel
}

// cancel cancels the run's context if it is in flight, reporting whether it was.
func (r *runRegistry) cancel(id string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	c, ok := r.runs[id]
	if ok {
		c()
	}
	return ok
}

func (r *runRegistry) done(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.runs, id)
}

func (r *runRegistry) running(id string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.runs[id]
	return ok
}

// launch runs fn on a fresh background context (NOT a request context — the run
// must outlive the HTTP call), registering its cancel handle for the run's
// duration so cancel and reconciliation can find it. Errors surface through the
// event log the run writes, so fn's return is intentionally discarded.
func (s *Server) launch(execID string, fn func(context.Context) (*engine.Result, error)) {
	ctx, cancel := context.WithCancel(context.Background())
	s.runs.add(execID, cancel)
	go func() {
		defer s.runs.done(execID)
		defer s.words.done(execID)
		defer cancel()
		_, _ = fn(ctx)
	}()
}

// Reconcile settles executions a prior process left in flight: any started run
// whose log does not end with an ExecutionFinished (the process died mid-run,
// including during a resume after a pause, approval decision, or failure) is
// closed with a Cancelled + terminal ExecutionFinished pair — existing catalog
// events, so REQ-EVENT-01 stays closed and the hash chain (ADR 0007) continues —
// leaving it resumable and never reported as silently running (REQ-CTRL-02).
// Call once before serving; safe to call when nothing needs reconciling.
func (s *Server) Reconcile() {
	for _, id := range s.listExecutionIDs() {
		events, err := s.log.ReadAll(id)
		if err != nil {
			continue
		}
		started := false
		for _, ev := range events {
			if ev.Type == domain.ExecutionStarted {
				started = true
			}
		}
		if !started || !inFlight(events) {
			continue
		}
		now := time.Now().UTC()
		_ = s.log.Append(id, domain.Event{Type: domain.Cancelled, ExecutionID: id, Timestamp: now, Payload: map[string]any{"reason": "interrupted: wee serve restarted"}})
		_ = s.log.Append(id, domain.Event{Type: domain.ExecutionFinished, ExecutionID: id, Timestamp: now, Payload: map[string]any{"state": string(domain.ExecutionCancelled), "reason": "interrupted"}})
	}
	s.reconcileWatches()
}

// handleCancel cancels an in-flight run (REQ-CTRL-03). Cancellation flows through
// the engine's cooperative path (REQ-RUNTIME-05): it emits Cancelled, persists
// partial state, and finalizes. A run that is not in flight (already terminal)
// is a 409 — nothing to cancel.
func (s *Server) handleCancel(w http.ResponseWriter, r *http.Request) {
	if s.runs.cancel(r.PathValue("id")) {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	http.Error(w, "execution is not running", http.StatusConflict)
}

// retryRequest is the body of POST resume/retry. From "" resumes (re-runs failed
// and never-started nodes, reusing finished ones — this is retry-failed). A From
// node re-runs that node and its downstream too (retry-from-node, REQ-CTRL-03).
// Budget holds the limits a person raised for a run that stopped at one; a zero
// keeps that limit (REQ-BUDGET-06).
type retryRequest struct {
	From   string         `json:"from,omitempty"`
	Budget *domain.Budget `json:"budget,omitempty"`
}

// handleRetry resumes or retries an execution (REQ-CTRL-03/04). It rebuilds the
// engine from the recorded run params, then runs Resume — or ResumeFrom when a
// node is named — so completed upstream work is reused, never repeated or
// re-charged. Refuses if the run is already in flight, or if it cannot read what
// was asked: a limit it dropped would stop the run again.
func (s *Server) handleRetry(w http.ResponseWriter, r *http.Request) {
	if s.assemble == nil {
		http.Error(w, "run controls not configured on this server", http.StatusNotImplemented)
		return
	}
	var req retryRequest // empty body is fine (plain resume)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		http.Error(w, "invalid retry body: "+err.Error(), http.StatusBadRequest)
		return
	}
	s.decisionMu.Lock()
	defer s.decisionMu.Unlock()
	id := r.PathValue("id")
	if s.runs.running(id) {
		http.Error(w, "execution is already running", http.StatusConflict)
		return
	}

	asm, rp, err := s.assemblyFor(id)
	if err != nil {
		s.writeAssemblyError(w, err)
		return
	}
	current := s.currentSettings(&rp)
	if req.Budget != nil {
		if err := asm.Scheduler.RaiseBudget(id, *req.Budget, current); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	if err := s.writeRunParams(id, rp); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	from := strings.TrimSpace(req.From)
	s.launch(id, func(ctx context.Context) (*engine.Result, error) {
		if from != "" {
			return asm.Scheduler.ResumeFrom(ctx, id, from, current)
		}
		return asm.Scheduler.Resume(ctx, id, current)
	})
	writeJSON(w, http.StatusOK, runResponse{ExecutionID: id})
}

// handleReexecute re-runs a recorded execution's frozen workflow as a NEW
// execution (REQ-CTRL-03, REQ-REPLAY-02): the node cache reuses every unchanged
// node, only invalidated nodes reach a model or tool. The new run inherits the
// original's run params so it too can be resumed/retried later.
func (s *Server) handleReexecute(w http.ResponseWriter, r *http.Request) {
	if s.assemble == nil || s.newID == nil {
		http.Error(w, "run controls not configured on this server", http.StatusNotImplemented)
		return
	}
	id := r.PathValue("id")
	asm, rp, err := s.assemblyFor(id)
	if err != nil {
		s.writeAssemblyError(w, err)
		return
	}
	newID := s.newID(asm.Workflow.ID)
	rp.Trigger = nil // a re-execution is started by the user, not by the original watch
	current := s.currentSettings(&rp)
	if err := s.writeRunParams(newID, rp); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	rex := replay.NewReexecuter(s.log, asm.Scheduler)
	s.launch(newID, func(ctx context.Context) (*engine.Result, error) {
		return rex.Reexecute(ctx, id, newID, current)
	})
	writeJSON(w, http.StatusOK, runResponse{ExecutionID: newID})
}

// Approval is a pending or decided mutation checkpoint for one execution
// (engine.Approval, shared with the SDK).
type Approval = engine.Approval

const (
	maxFeedbackChars = 4000
	maxReasonChars   = 1000
)

// decisionRequest is the optional body of an approval decision: the reason
// for a rejection, the feedback a change request needs, the text a person
// changed before approving a write (ADR 0026), or that an approval also answers
// in later runs (ADR 0027).
type decisionRequest struct {
	Feedback string  `json:"feedback,omitempty"`
	Reason   string  `json:"reason,omitempty"`
	Edit     *string `json:"edit,omitempty"`
	Remember bool    `json:"remember,omitempty"`
}

func (s *Server) handleListApprovals(w http.ResponseWriter, r *http.Request) {
	approvals, err := s.approvals(r.PathValue("id"))
	if err != nil {
		http.Error(w, "unknown execution", http.StatusNotFound)
		return
	}
	out := make([]Approval, 0, len(approvals))
	for _, a := range approvals {
		out = append(out, a)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleApprove(w http.ResponseWriter, r *http.Request) {
	s.handleApprovalDecision(w, r, domain.ApprovalGranted)
}

func (s *Server) handleReject(w http.ResponseWriter, r *http.Request) {
	s.handleApprovalDecision(w, r, domain.ApprovalRejected)
}

func (s *Server) handleRequestChanges(w http.ResponseWriter, r *http.Request) {
	s.handleApprovalDecision(w, r, domain.ApprovalChangesRequested)
}

func (s *Server) handleApprovalDecision(w http.ResponseWriter, r *http.Request, decision domain.EventType) {
	if s.assemble == nil {
		http.Error(w, "run controls not configured on this server", http.StatusNotImplemented)
		return
	}
	var body decisionRequest
	// Room for the whole text of an edited file, escaped as JSON.
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		http.Error(w, "invalid decision body", http.StatusBadRequest)
		return
	}
	body.Feedback, body.Reason = strings.TrimSpace(body.Feedback), strings.TrimSpace(body.Reason)
	switch {
	case decision == domain.ApprovalChangesRequested && body.Feedback == "":
		http.Error(w, "feedback is required to request changes", http.StatusBadRequest)
		return
	case utf8.RuneCountInString(body.Feedback) > maxFeedbackChars:
		http.Error(w, fmt.Sprintf("feedback is longer than %d characters", maxFeedbackChars), http.StatusBadRequest)
		return
	case utf8.RuneCountInString(body.Reason) > maxReasonChars:
		http.Error(w, fmt.Sprintf("reason is longer than %d characters", maxReasonChars), http.StatusBadRequest)
		return
	case body.Edit != nil && decision != domain.ApprovalGranted:
		http.Error(w, "only an approval can carry an edited text", http.StatusBadRequest)
		return
	case body.Remember && decision != domain.ApprovalGranted:
		http.Error(w, "only an approval can answer in later runs", http.StatusBadRequest)
		return
	}

	s.decisionMu.Lock()
	defer s.decisionMu.Unlock()
	id := r.PathValue("id")
	if s.runs.running(id) {
		http.Error(w, "execution is already running", http.StatusConflict)
		return
	}
	// Assemble before recording: a decision this server cannot resume (an SDK
	// run has no run params here) must leave the checkpoint pending.
	asm, rp, err := s.assemblyFor(id)
	if err != nil {
		s.writeAssemblyError(w, err)
		return
	}
	checkpoint := r.PathValue("checkpoint")
	if body.Remember {
		if known, err := s.approvals(id); err != nil || known[checkpoint].StandingKey == "" {
			http.Error(w, "only an approval of a saved workflow can answer in later runs; approve this one alone", http.StatusConflict)
			return
		}
	}
	var approval Approval
	var appended bool
	if body.Edit != nil {
		approval, appended, err = engine.ApproveEdited(s.log, s.store, id, checkpoint, *body.Edit)
	} else {
		approval, appended, err = engine.DecideApproval(s.log, id, checkpoint, decision, body.Reason, body.Feedback)
	}
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			http.Error(w, "unknown or stale approval checkpoint", http.StatusConflict)
			return
		}
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	status := http.StatusAccepted
	if !appended {
		status = http.StatusOK
	} else {
		current := s.currentSettings(&rp)
		_ = s.writeRunParams(id, rp) // the decision stands; the run goes on without this note
		s.launch(id, func(ctx context.Context) (*engine.Result, error) {
			if decision == domain.ApprovalChangesRequested {
				return asm.Scheduler.ResumeFrom(ctx, id, approval.Revise, current)
			}
			return asm.Scheduler.Resume(ctx, id, current)
		})
	}
	if body.Remember {
		if err := s.keepApproval(rp.Workflow, id, approval); err != nil {
			http.Error(w, "The step was approved, but later runs will ask again: "+err.Error(), http.StatusInternalServerError)
			return
		}
	}
	writeJSON(w, status, approval)
}

// approvals lists a run's checkpoints. Only those of a saved workflow say what
// they would cover in later runs: nothing else has a place to keep it.
func (s *Server) approvals(execID string) (map[string]Approval, error) {
	out, err := engine.Approvals(s.log, execID)
	if err != nil {
		return nil, err
	}
	rp, _ := s.readRunParams(execID) // an SDK run has none
	if _, ok := s.savedWorkflow(rp.Workflow); !ok {
		for id, a := range out {
			a.StandingKey = ""
			out[id] = a
		}
	}
	return out, nil
}

// savedWorkflow returns the library entry whose workflow ref is, if any.
func (s *Server) savedWorkflow(ref string) (LibraryEntry, bool) {
	e, err := s.readLibraryEntry(filepath.Base(filepath.Dir(ref)))
	return e, err == nil && e.Path == ref
}

// keepApproval lets an approval answer in later runs of its workflow (ADR 0027).
func (s *Server) keepApproval(ref, execID string, a Approval) error {
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	e, ok := s.savedWorkflow(ref)
	if !ok {
		return errUnknownWorkflow
	}
	if slices.ContainsFunc(e.Standing, func(st LibraryStanding) bool { return st.Key == a.StandingKey }) {
		return nil
	}
	what := maps.Clone(a.Mutation)
	delete(what, "diff")
	e.Standing = append(e.Standing, LibraryStanding{
		Key: a.StandingKey, NodeID: a.NodeID, Mutation: what,
		Standing: engine.Standing{ExecutionID: execID, ApprovedAt: time.Now().UTC()},
	})
	return s.writeLibraryEntry(e)
}

// assembleRun assembles a run that the approvals kept with its workflow also
// answer in (ADR 0027).
func (s *Server) assembleRun(ref string, model *domain.ModelConfig) (*Assembly, error) {
	asm, err := s.assemble(ref, model)
	if err != nil {
		return nil, err
	}
	asm.Scheduler.Standing = func(key string) (engine.Standing, bool) {
		if e, ok := s.savedWorkflow(ref); ok {
			for _, st := range e.Standing {
				if st.Key == key {
					return st.Standing, true
				}
			}
		}
		return engine.Standing{}, false
	}
	asm.Scheduler.Live = s.words.add
	return asm, nil
}

// assemblyFor rebuilds the engine for a recorded execution from its persisted
// run params (the workflow ref). Returns os.ErrNotExist (wrapped) if the
// execution or its run params are unknown.
func (s *Server) assemblyFor(execID string) (*Assembly, runParams, error) {
	rp, err := s.readRunParams(execID)
	if err != nil {
		return nil, runParams{}, err
	}
	asm, err := s.assembleRun(rp.Workflow, rp.Model)
	if err != nil {
		return nil, runParams{}, err
	}
	return asm, rp, nil
}

// writeAssemblyError maps an assemblyFor error to a status: a missing execution/
// run params is 404, anything else (a workflow that no longer loads/validates)
// is 400.
func (s *Server) writeAssemblyError(w http.ResponseWriter, err error) {
	if errors.Is(err, os.ErrNotExist) {
		http.Error(w, "unknown execution or missing run parameters (started before this server version?)", http.StatusNotFound)
		return
	}
	http.Error(w, err.Error(), http.StatusBadRequest)
}

// effectiveCache resolves the cache mode for a run: an explicit request value
// wins, then persisted settings, then the server default, else CacheOn.
func (s *Server) effectiveCache(reqCache string) engine.CacheMode {
	if m, ok := cacheModeFromString(reqCache); ok {
		return m
	}
	if set, err := s.settings.Load(); err == nil {
		if m, ok := cacheModeFromString(set.CacheMode); ok {
			return m
		}
	}
	if s.defaultCache != "" {
		return s.defaultCache
	}
	return engine.CacheOn
}

// effectiveBudget resolves the budget for a run: an explicit request override
// wins; otherwise the workflow's own budget, backfilled from the persisted
// default only when the workflow sets no cost cap of its own.
func (s *Server) effectiveBudget(wf *domain.Workflow, override float64) domain.Budget {
	b := wf.Budget
	switch {
	case override > 0:
		b.MaxCostUSD = override
	case b.MaxCostUSD == 0:
		if set, err := s.settings.Load(); err == nil && set.DefaultBudgetUSD > 0 {
			b.MaxCostUSD = set.DefaultBudgetUSD
		}
	}
	return b
}

// currentSettings applies what Settings say now to a recorded run that goes on
// or starts again, and notes it in rp (REQ-CTRL-11, ADR 0030). What the run was
// asked for, and a workflow's own cost limit, stay.
func (s *Server) currentSettings(rp *runParams) func(*engine.RunOptions) {
	if rp.CacheFromSettings {
		rp.Cache = string(s.effectiveCache(""))
	}
	if rp.BudgetFromSettings {
		rp.BudgetUSD = s.effectiveBudget(&domain.Workflow{}, 0).MaxCostUSD
	}
	run := *rp
	set, _ := s.settings.Load()
	return func(o *engine.RunOptions) {
		o.Cache = engine.CacheMode(run.Cache)
		if run.BudgetFromSettings {
			o.Budget.MaxCostUSD = run.BudgetUSD
		}
		// A connection deleted since keeps what the run recorded.
		for _, c := range set.Connections {
			if _, used := o.ConnectionRefs[c.ID]; used {
				o.ConnectionRefs[c.ID] = connectionRef(c)
			}
		}
	}
}

func cacheModeFromString(s string) (engine.CacheMode, bool) {
	switch s {
	case "on":
		return engine.CacheOn, true
	case "off":
		return engine.CacheOff, true
	case "readonly":
		return engine.CacheReadOnly, true
	default:
		return "", false
	}
}

// runParams records how a run was started so it can be resumed, retried, or
// re-executed later without the caller re-supplying anything — the per-execution
// entry of M2.2's execution index (ADR 0012). It holds no secret: Inputs are
// non-secret by construction (REQ-INPUT-01), the workflow ref is a path, and
// secrets stay "${env:...}" references resolved fresh at call time.
type runParams struct {
	Workflow  string            `json:"workflow"`
	Inputs    map[string]string `json:"inputs,omitempty"`
	Cache     string            `json:"cache,omitempty"`
	BudgetUSD float64           `json:"budgetUsd,omitempty"`
	// Neither the request nor the workflow chose these, so a resumed or repeated
	// run reads them from Settings again. A run recorded before them keeps its own.
	CacheFromSettings             bool        `json:"cacheFromSettings,omitempty"`
	BudgetFromSettings            bool        `json:"budgetFromSettings,omitempty"`
	AllowMutationsWithoutApproval bool        `json:"allowMutationsWithoutApproval,omitempty"`
	Trigger                       *RunTrigger `json:"trigger,omitempty"`
	// Model is the run's model override; resume, retry, re-run, and approval
	// decisions assemble with it again (REQ-MODEL-07).
	Model *domain.ModelConfig `json:"model,omitempty"`
	// StepTest is the step the run tests alone (REQ-CTRL-10).
	StepTest string `json:"stepTest,omitempty"`
}

const runParamsFile = "runparams.json"

func (s *Server) writeRunParams(execID string, rp runParams) error {
	dir := s.log.Dir(execID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("server: create execution dir: %w", err)
	}
	data, err := json.MarshalIndent(rp, "", "  ")
	if err != nil {
		return fmt.Errorf("server: encode run params: %w", err)
	}
	return atomicWrite(filepath.Join(dir, runParamsFile), data)
}

func (s *Server) readRunParams(execID string) (runParams, error) {
	data, err := os.ReadFile(filepath.Join(s.log.Dir(execID), runParamsFile))
	if err != nil {
		return runParams{}, err
	}
	var rp runParams
	if err := json.Unmarshal(data, &rp); err != nil {
		return runParams{}, fmt.Errorf("server: decode run params for %s: %w", execID, err)
	}
	return rp, nil
}

// atomicWrite writes data to path via a temp file in the same directory plus a
// rename, so a crash mid-write never leaves a truncated file (NFR-CTRL-01).
func atomicWrite(path string, data []byte) error {
	return publishFile(path, data, os.Rename)
}

// atomicCreate publishes a complete file only if the destination is absent.
// The temporary file and destination are in the same directory, so the hard
// link is atomic and cannot replace an entry created by another process.
func atomicCreate(path string, data []byte) error {
	return publishFile(path, data, os.Link)
}

func publishFile(path string, data []byte, publish func(string, string) error) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, filepath.Base(path)+".*.tmp")
	if err != nil {
		return fmt.Errorf("server: temp file: %w", err)
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("server: write: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("server: close: %w", err)
	}
	if err := publish(tmpName, path); err != nil {
		return fmt.Errorf("server: commit: %w", err)
	}
	return nil
}
