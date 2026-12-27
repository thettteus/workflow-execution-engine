package engine

import (
	"errors"
	"fmt"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
)

// StepTest records that an execution ran one step alone (REQ-CTRL-10, ADR 0022).
// The steps before it did not run: their outputs came from an earlier run.
type StepTest struct {
	Step string `json:"step"`
	// Source is the run the outputs came from, empty for a step with none before it.
	Source string            `json:"source,omitempty"`
	Reused map[string]Reused `json:"reused,omitempty"`
}

// Reused is the recorded output of a step that a test did not run.
type Reused struct {
	Hash string              `json:"hash"`
	Type domain.ArtifactType `json:"type"`
}

// StepTest prepares a test of one step of wf with the outputs of the run source:
// the workflow with only that step and the ones before it, the options that make
// Run execute the step alone, and that run's inputs. It refuses when a step before
// it no longer does what it did, or never finished there. workers are the ones wf
// uses now. Without a source, only a step with none before it can be tested.
func (s *Scheduler) StepTest(wf *domain.Workflow, step, source string, workers map[string]domain.Worker) (*domain.Workflow, *StepTest, map[string]string, error) {
	node, ok := nodeByID(wf, step)
	if !ok {
		return nil, nil, nil, fmt.Errorf("the workflow has no step %q", step)
	}
	for _, n := range wf.Nodes {
		if n.OnFailure != nil && n.OnFailure.Mode == domain.FailFallback && n.OnFailure.FallbackNode == step {
			return nil, nil, nil, fmt.Errorf("it runs only when the step %q fails", n.ID)
		}
	}
	if source == "" {
		for _, e := range wf.Edges {
			if e.To == step {
				return nil, nil, nil, errors.New("the steps before it have no recorded run yet: run the workflow once first")
			}
		}
		return alone(wf, node, nil), &StepTest{Step: step}, nil, nil
	}
	snap, done, err := s.reconstruct(source)
	if err != nil {
		return nil, nil, nil, err
	}
	if snap.StepTest != nil {
		return nil, nil, nil, errors.New("that run is a test of one step")
	}
	passed, err := s.passed(source, step)
	if err != nil {
		return nil, nil, nil, err
	}

	reused := map[string]Reused{}
	fed, before := false, false
	for id := range ancestors(wf, step) {
		now, _ := nodeByID(wf, id)
		then, ran := nodeByID(&snap.Workflow, id)
		if !ran || !sameStep(then, now, snap.Workers, workers) {
			return nil, nil, nil, fmt.Errorf("the step %q changed since that run", id)
		}
		out, finished := done[id]
		if finished {
			reused[id] = Reused{Hash: out.Hash, Type: out.Type}
		}
		for _, e := range wf.Edges {
			if e.From != id || e.To != step {
				continue
			}
			before = true
			fed = fed || finished
			if !finished && !passed {
				return nil, nil, nil, fmt.Errorf("the step %q did not finish in that run", id)
			}
		}
	}
	if before && !fed {
		return nil, nil, nil, errors.New("no step before it finished in that run")
	}
	inputs := map[string]string{}
	for _, in := range wf.Inputs {
		if value, ok := snap.Inputs[in.Name]; ok {
			inputs[in.Name] = value
		}
	}
	return alone(wf, node, reused), &StepTest{Step: step, Source: source, Reused: reused}, inputs, nil
}

// passed reports whether the run got as far as step or ended well. A step before
// it without an output was then on a path the run did not take.
func (s *Scheduler) passed(execID, step string) (bool, error) {
	events, err := s.log.ReadAll(execID)
	if err != nil {
		return false, err
	}
	for _, ev := range events {
		if ev.NodeID == step {
			return true, nil
		}
		if ev.Type == domain.ExecutionFinished && ev.Payload["state"] == string(domain.ExecutionSucceeded) {
			return true, nil
		}
	}
	return false, nil
}

// alone is wf with one step and what feeds it. The step runs whatever a condition
// says, and what would send the run elsewhere is gone: a fallback, or a review
// that asks an earlier step for changes.
func alone(wf *domain.Workflow, node domain.Node, reused map[string]Reused) *domain.Workflow {
	out := *wf
	node.Revise = ""
	if node.OnFailure != nil && node.OnFailure.Mode == domain.FailFallback {
		node.OnFailure = nil
	}
	out.Nodes, out.Edges = []domain.Node{}, []domain.Edge{}
	for _, n := range wf.Nodes {
		if _, ok := reused[n.ID]; ok {
			out.Nodes = append(out.Nodes, n)
		}
	}
	out.Nodes = append(out.Nodes, node)
	for _, e := range wf.Edges {
		_, from := reused[e.From]
		_, to := reused[e.To]
		if e.To == node.ID {
			e.Condition, to = nil, true
		}
		if from && to {
			out.Edges = append(out.Edges, e)
		}
	}
	return &out
}

// sameStep reports whether a step still does what it did in an earlier run. The
// model may be another one, and so may the version its Worker was saved under.
func sameStep(then, now domain.Node, workersThen, workersNow map[string]domain.Worker) bool {
	of := func(n domain.Node, workers map[string]domain.Worker) (string, error) {
		w, known := workers[n.Worker]
		if known {
			n.Worker, w.Version, w.Model = "", "", domain.ModelConfig{}
		}
		return canonical.Hash([]any{n.Worker, n.Tool, n.ContextPolicy, w})
	}
	a, err := of(then, workersThen)
	if err != nil {
		return false
	}
	b, err := of(now, workersNow)
	return err == nil && a == b
}

// ancestors is every node from which step can be reached.
func ancestors(wf *domain.Workflow, step string) map[string]bool {
	seen := map[string]bool{}
	for queue := []string{step}; len(queue) > 0; queue = queue[1:] {
		for _, e := range wf.Edges {
			if e.To == queue[0] && !seen[e.From] {
				seen[e.From] = true
				queue = append(queue, e.From)
			}
		}
	}
	return seen
}

// outputs loads what a test reuses, as if those steps had just finished.
func (s *Scheduler) outputs(t *StepTest) (map[string]nodeOutput, error) {
	if t == nil {
		return nil, nil
	}
	out := make(map[string]nodeOutput, len(t.Reused))
	for id, r := range t.Reused {
		content, err := s.store.Get(r.Hash)
		if err != nil {
			return nil, fmt.Errorf("engine: reload the output of %q: %w", id, err)
		}
		out[id] = nodeOutput{Hash: r.Hash, Content: content, Type: r.Type}
	}
	return out, nil
}
