package engine_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/model"
)

// cutProvider cuts its first cuts answers at the output limit.
type cutProvider struct {
	fakeProvider
	cuts   int
	params []model.Params
	second error // what the second call fails with
}

func (p *cutProvider) Complete(ctx context.Context, msgs []model.Message, params model.Params) (model.Response, error) {
	p.params = append(p.params, params)
	if p.second != nil && len(p.params) == 2 {
		return model.Response{}, p.second
	}
	resp, err := p.fakeProvider.Complete(ctx, msgs, params)
	resp.Truncated = p.callCount() <= p.cuts
	return resp, err
}

// TestCutAnswerIsFinished: an answer cut at its output limit is finished by one
// more call instead of being thrown away (REQ-BUDGET-05).
func TestCutAnswerIsFinished(t *testing.T) {
	w := scoreWorker(0)
	w.Model.Params = map[string]any{"max_tokens": 5, "response_format": map[string]any{"type": "json_object"}}
	p := &cutProvider{fakeProvider: fakeProvider{outputs: []string{`{"score":0.9,"iss`, `ues":["nit"]}`}}, cuts: 1}
	ex := engine.NewWorkerExecutor(engine.MapWorkerSource{"reviewer@1.0.0": w}, fakeRegistry(p))

	res, err := ex.Execute(context.Background(), engine.NodeRequest{Node: domain.Node{ID: "A", Worker: "reviewer@1.0.0"}})
	if err != nil {
		t.Fatal(err)
	}
	if string(res.Content) != `{"score":0.9,"issues":["nit"]}` || !res.Continued || res.Tokens != 30 {
		t.Errorf("result = %+v, want the joined answer with the tokens of both calls", res)
	}
	msgs := p.messages(1)
	if got := msgs[len(msgs)-2]; got.Role != model.RoleAssistant || got.Content != `{"score":0.9,"iss` {
		t.Errorf("the second call did not carry the cut answer: %+v", got)
	}
	if _, ok := p.params[1].Extra["response_format"]; ok || w.Model.Params["response_format"] == nil {
		t.Error("only the second call must go without the JSON format")
	}
}

// TestWholeAnswerIsNotAskedAgain: some models write the whole JSON and fill what
// is left with white space until the limit. Nothing is missing.
func TestWholeAnswerIsNotAskedAgain(t *testing.T) {
	p := &cutProvider{fakeProvider: fakeProvider{outputs: []string{`{"score":0.9,"issues":[]}` + "\n\n\n"}}, cuts: 1}
	ex := engine.NewWorkerExecutor(engine.MapWorkerSource{"reviewer@1.0.0": scoreWorker(0)}, fakeRegistry(p))

	res, err := ex.Execute(context.Background(), engine.NodeRequest{Node: domain.Node{ID: "A", Worker: "reviewer@1.0.0"}})
	if err != nil || res.Continued || len(p.params) != 1 {
		t.Errorf("err = %v, continued = %v, calls = %d; want the first answer kept", err, res.Continued, len(p.params))
	}
}

// TestAnswerThatStaysCutFails: one more call is the bound. A step whose answer
// still is not whole says that its limit is the problem: the rest was cut too,
// the model refused the second call, or it started over instead of going on.
func TestAnswerThatStaysCutFails(t *testing.T) {
	for name, p := range map[string]*cutProvider{
		"cut twice":   {fakeProvider: fakeProvider{outputs: []string{`{"score":0.9,"iss`, `ues":["ni`}}, cuts: 2},
		"refused":     {fakeProvider: fakeProvider{outputs: []string{`{"score":0.9,"iss`}}, cuts: 2, second: &model.FatalError{Err: errors.New("the context is full")}},
		"starts over": {fakeProvider: fakeProvider{outputs: []string{`{"score":0.9,"iss`, `{"score":0.9,"issues":[]}`}}, cuts: 1},
	} {
		ex := engine.NewWorkerExecutor(engine.MapWorkerSource{"reviewer@1.0.0": scoreWorker(0)}, fakeRegistry(p))

		_, err := ex.Execute(context.Background(), engine.NodeRequest{Node: domain.Node{ID: "A", Worker: "reviewer@1.0.0"}})
		if !engine.IsContractViolation(err) || !strings.Contains(err.Error(), "max_tokens") {
			t.Errorf("%s: err = %v, want a violation that names max_tokens", name, err)
		}
		if len(p.params) != 2 {
			t.Errorf("%s: calls = %d, want 2", name, len(p.params))
		}
	}
}

// TestSecondCallThatFailsCountsTheFirst: the attempt starts over, and what its
// first call spent still counts (REQ-BUDGET-03).
func TestSecondCallThatFailsCountsTheFirst(t *testing.T) {
	p := &cutProvider{fakeProvider: fakeProvider{outputs: []string{`{"score":0.9,"iss`, `{"score":0.9,"issues":[]}`}}, cuts: 1, second: &model.TransientError{Err: errors.New("try later")}}
	s, log := newScheduler(t, engine.NewWorkerExecutor(engine.MapWorkerSource{"reviewer@1.0.0": scoreWorker(0)}, fakeRegistry(p)))
	wf := &domain.Workflow{ID: "sp", Version: "1.0.0", Nodes: []domain.Node{{ID: "A", Worker: "reviewer@1.0.0"}}}
	res, err := s.Run(context.Background(), wf, engine.RunOptions{ExecutionID: "e1", RetryBackoff: -1, Budget: domain.Budget{MaxRetriesPerNode: 1}})
	if err != nil || res.SpentTokens != 30 {
		t.Fatalf("err = %v, tokens = %d; want 15 of the cut answer and 15 of the whole one", err, res.SpentTokens)
	}
	events, _ := log.ReadAll("e1")
	if got := lastPayload(t, events, domain.Retry)["attemptTokens"]; got != float64(15) {
		t.Errorf("Retry attemptTokens = %v, want 15", got)
	}
}
