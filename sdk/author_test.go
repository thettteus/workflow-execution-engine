package sdk_test

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/sdk"
)

type replyProvider struct{ reply string }

func (p replyProvider) Complete(context.Context, []model.Message, model.Params) (model.Response, error) {
	return model.Response{Content: p.reply, InputTokens: 10, OutputTokens: 10}, nil
}

// TestAuthorRevisesAndAcceptReturnsARunnableWorkflow covers REQ-AUTHOR-02 and
// REQ-AUTHOR-03 from the SDK: a revision shows only the changed model, and the
// accepted bundle hashes like a hand-built workflow with the same graph.
func TestAuthorRevisesAndAcceptReturnsARunnableWorkflow(t *testing.T) {
	base, err := sdk.New("review", "1.0.0").
		Budget(domain.Budget{MaxCostUSD: 0.1, MaxTokens: 20000}).
		AIStep("review", reviewer("reviewer")).
		Tool("test", domain.ToolCall{ToolName: "terminal", Input: map[string]any{"command": "go", "args": []any{"test", "./..."}}}).
		Build()
	if err != nil {
		t.Fatal(err)
	}
	revised := base.Bundle()
	revised.Workers[0].Model.Model = "gpt-4.1"
	raw, _ := json.Marshal(revised)

	reg := model.NewRegistry()
	reg.Register("local", replyProvider{reply: string(raw)})
	draft, err := sdk.Author(context.Background(), "Use gpt-4.1 for the review.", sdk.AuthorOptions{
		Model:     sdk.ModelChoice{Provider: "local", ID: "qwen"},
		Providers: reg,
		Base:      base,
		MaxTokens: 10000,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !draft.Valid() || len(draft.Changes) != 1 || draft.Changes[0].Concern != "model" {
		t.Fatalf("problems=%v changes=%+v", draft.Problems, draft.Changes)
	}

	accepted, err := sdk.Accept(*draft.Draft)
	if err != nil {
		t.Fatal(err)
	}
	want, _ := canonical.Hash(base.Definition())
	got, _ := canonical.Hash(accepted.Definition())
	if got != want {
		t.Fatal("an unchanged graph hashes differently after Accept")
	}
	if accepted.Bundle().Workers[0].Model.Model != "gpt-4.1" {
		t.Fatal("Accept dropped the revised Worker")
	}
}

func TestAcceptRejectsAnInvalidBundle(t *testing.T) {
	_, err := sdk.Accept(sdk.Bundle{Workflow: domain.Workflow{ID: "x", Version: "1.0.0", Nodes: []domain.Node{{ID: "a", Worker: "missing@1.0.0"}}, Edges: []domain.Edge{}}})
	if err == nil {
		t.Fatal("Accept took a bundle whose worker is missing")
	}
}
