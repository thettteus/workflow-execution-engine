package engine_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
)

// TestARunNeedsAModelForEachStep verifies REQ-MODEL-09: a run without a model for
// a step ends before it writes or calls anything.
func TestARunNeedsAModelForEachStep(t *testing.T) {
	wf := &domain.Workflow{ID: "w", Version: "1.0.0", Nodes: []domain.Node{{ID: "read", Worker: "a@1.0.0"}, {ID: "answer", Worker: "b@1.0.0"}}}
	named := domain.ModelConfig{Provider: "p", Model: "m"}
	workers := map[string]domain.Worker{"a@1.0.0": {ID: "a", Model: named}, "b@1.0.0": {ID: "b", Model: domain.ModelConfig{Params: map[string]any{"temperature": 0}}}}

	err := engine.CheckModels(wf, workers, "")
	if !errors.Is(err, engine.ErrMissingModel) || !strings.HasSuffix(err.Error(), ": answer") {
		t.Fatalf("err = %v, want the step that names none", err)
	}
	if err := engine.CheckModels(wf, workers, "read"); err != nil {
		t.Errorf("a test of the other step: %v", err)
	}
	s, log := newScheduler(t, newStub())
	if _, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e", Workers: workers}); !errors.Is(err, engine.ErrMissingModel) {
		t.Errorf("run = %v", err)
	}
	if events, _ := log.ReadAll("e"); len(events) != 0 {
		t.Errorf("a run that did not start left %d events", len(events))
	}

	chosen := domain.RunModel{Provider: "local", Model: "x"}
	keep := chosen
	keep.KeepStepModels = true
	own := domain.ModelConfig{Provider: "p", Model: "m", Params: map[string]any{"temperature": 0}, Cascade: []domain.ModelConfig{named}}
	if got := chosen.Over(own); got.Model != "x" || got.Provider != "local" || got.Cascade != nil || got.Params == nil {
		t.Errorf("for every step = %+v", got)
	}
	if got := keep.Over(own); got.Model != "m" || len(got.Cascade) != 1 {
		t.Errorf("a step keeps the model it names: %+v", got)
	}
	if got := keep.Over(domain.ModelConfig{}); got.Model != "x" {
		t.Errorf("a step that names none = %+v", got)
	}
}
