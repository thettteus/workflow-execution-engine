package engine

import (
	"errors"
	"fmt"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/domain"
)

// ErrMissingModel is returned by CheckModels. Like ErrMissingInput, it stops a
// run before any step starts.
var ErrMissingModel = errors.New("choose a model for this run")

// WithoutModel returns the AI steps of wf that name no model (ADR 0036). Workers
// has the definition of each step as the run would call it, by "id@version".
func WithoutModel(wf *domain.Workflow, workers map[string]domain.Worker) []string {
	var steps []string
	for _, n := range wf.Nodes {
		if w, known := workers[n.Worker]; known && w.Model.Model == "" {
			steps = append(steps, n.ID)
		}
	}
	return steps
}

// CheckModels fails when a step has no model and the run chose none. A test of
// one step, named in only, needs a model for that step alone.
func CheckModels(wf *domain.Workflow, workers map[string]domain.Worker, only string) error {
	var steps []string
	for _, step := range WithoutModel(wf, workers) {
		if only == "" || step == only {
			steps = append(steps, step)
		}
	}
	if len(steps) == 0 {
		return nil
	}
	return fmt.Errorf("%w: %s", ErrMissingModel, strings.Join(steps, ", "))
}
