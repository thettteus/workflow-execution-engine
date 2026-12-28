package server

import (
	"context"
	"net/http"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
)

// StepTestPlan says what a test of one step will use, before it runs (REQ-UI-43).
type StepTestPlan struct {
	// Source is the run the outputs and the inputs come from, empty for a step
	// with none before it in a workflow that never ran.
	Source    string `json:"source,omitempty"`
	StartedAt string `json:"startedAt,omitempty"`
	// Model is set for an AI step, Tool for the others.
	Model string `json:"model,omitempty"`
	Tool  string `json:"tool,omitempty"`
	// MaxCostUSD is the limit of the test, 0 when there is none.
	MaxCostUSD float64 `json:"maxCostUsd,omitempty"`
}

// stepTest is a test that is ready to start.
type stepTest struct {
	plan  StepTestPlan
	asm   *Assembly
	wf    *domain.Workflow
	test  *engine.StepTest
	model *domain.ModelConfig
	in    map[string]string
	path  string // of the saved workflow
}

func (s *Server) handleStepTestPlan(w http.ResponseWriter, r *http.Request) {
	if t, ok := s.prepareStepTest(w, r); ok {
		writeJSON(w, http.StatusOK, t.plan)
	}
}

// handleStepTest runs one step of a saved workflow alone (REQ-CTRL-10, ADR
// 0022). It keeps the cost limit and the approvals of a full run.
func (s *Server) handleStepTest(w http.ResponseWriter, r *http.Request) {
	t, ok := s.prepareStepTest(w, r)
	if !ok {
		return
	}
	refs, err := s.resolveConnectionRefs(t.asm, nil)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	cache := s.effectiveCache("")
	budget := s.effectiveBudget(t.asm.Workflow, 0)
	id := s.newID(t.wf.ID)
	if err := s.writeRunParams(id, runParams{
		Workflow:           t.path,
		Inputs:             t.in,
		Cache:              string(cache),
		BudgetUSD:          budget.MaxCostUSD,
		CacheFromSettings:  true,
		BudgetFromSettings: t.asm.Workflow.Budget.MaxCostUSD == 0,
		Model:              t.model,
		StepTest:           t.test.Step,
	}); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	opts := engine.RunOptions{
		ExecutionID:      id,
		Budget:           budget,
		Cache:            cache,
		DefinitionHashes: t.asm.DefinitionHashes,
		Workers:          t.asm.Workers,
		Inputs:           t.in,
		ConnectionRefs:   refs,
		StepTest:         t.test,
	}
	s.launch(id, func(ctx context.Context) (*engine.Result, error) {
		return t.asm.Scheduler.Run(ctx, t.wf, opts)
	})
	writeJSON(w, http.StatusOK, runResponse{ExecutionID: id})
}

// prepareStepTest finds the newest run whose outputs the step can use. When it
// finds none, it answers with the reason of the newest one.
func (s *Server) prepareStepTest(w http.ResponseWriter, r *http.Request) (*stepTest, bool) {
	if s.assemble == nil || s.newID == nil {
		http.Error(w, "run not configured on this server", http.StatusNotImplemented)
		return nil, false
	}
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return nil, false
	}
	t := &stepTest{path: e.Path}
	saved := map[string]string{}
	if e.RunSetup != nil {
		t.model, saved = e.RunSetup.Model.config(), e.RunSetup.Inputs
	}
	if t.asm, err = s.assembleRun(t.path, t.model); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return nil, false
	}
	step := r.PathValue("step")
	runs, err := s.runsOf(&e)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return nil, false
	}
	var refused error
	tries := 0
	for _, run := range runs {
		if run.StepTest != "" || run.State == "running" {
			continue
		}
		// shortcut: only the newest runs are read, list more when a person can choose one.
		if tries++; tries > mostRuns {
			break
		}
		var err error
		if t.wf, t.test, t.in, err = t.asm.Scheduler.StepTest(t.asm.Workflow, step, run.ID, t.asm.Workers); err == nil {
			if _, err = engine.ResolveWorkflowInputs(t.wf.Inputs, t.in); err == nil {
				t.plan.Source, t.plan.StartedAt = run.ID, run.StartedAt
				break
			}
		}
		t.test = nil
		if refused == nil {
			refused = err
		}
	}
	if t.test == nil {
		t.in = saved
		if t.wf, t.test, _, err = t.asm.Scheduler.StepTest(t.asm.Workflow, step, "", nil); err == nil {
			_, err = engine.ResolveWorkflowInputs(t.wf.Inputs, t.in)
		}
		if err != nil {
			if refused == nil {
				refused = err
			}
			http.Error(w, refused.Error(), http.StatusConflict)
			return nil, false
		}
	}
	t.plan.MaxCostUSD = s.effectiveBudget(t.asm.Workflow, 0).MaxCostUSD
	for _, n := range t.wf.Nodes {
		if n.ID != step {
			continue
		}
		if n.Tool != nil {
			t.plan.Tool = n.Tool.ToolName
		} else {
			t.plan.Model = t.asm.Workers[n.Worker].Model.Model
		}
	}
	return t, true
}
