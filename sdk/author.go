package sdk

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/model/providers"
)

// Bundle is a workflow and the Workers its AI steps use: what authoring
// drafts, and what Accept turns into a runnable Workflow.
type Bundle = author.Bundle

// Draft is an authoring result: the draft, its problems, the changes against
// the base, and how it was made. Nothing in it has run.
type Draft = author.Result

// AuthorOptions configures one authoring call (REQ-AUTHOR-05). Model and the
// budget are for authoring only; ExecutionModel is what new AI steps should
// use when they run.
type AuthorOptions struct {
	// Model drafts the workflow. Required.
	Model ModelChoice
	// Providers resolves Model.Provider. Default providers.Default().
	Providers *model.Registry
	// Base is the workflow to revise. Nil drafts a new one.
	Base *Workflow
	// ExecutionModel is suggested for new AI steps.
	ExecutionModel *ModelChoice
	// MaxTokens and MaxCostUSD bound authoring; at least one is required.
	MaxTokens  int64
	MaxCostUSD float64
}

// Author drafts a workflow from a description, or revises Base. It never runs
// the draft, calls its tools, grants permissions or approves anything
// (REQ-AUTHOR-04): review the Draft, then call Accept and Run yourself.
func Author(ctx context.Context, description string, opts AuthorOptions) (Draft, error) {
	if opts.Model.Provider == "" || opts.Model.ID == "" {
		return Draft{}, errors.New("sdk: AuthorOptions.Model needs a provider and a model")
	}
	reg := opts.Providers
	if reg == nil {
		reg = providers.Default()
	}
	client, err := reg.Get(opts.Model.Provider)
	if err != nil {
		return Draft{}, fmt.Errorf("sdk: authoring model: %w", err)
	}
	req := author.Request{
		Description: description,
		Connection:  opts.Model.Provider,
		Model:       domain.ModelConfig{Provider: opts.Model.Provider, Model: opts.Model.ID},
		Client:      client,
		Tools:       author.Builtin(),
		MaxTokens:   opts.MaxTokens,
		MaxCostUSD:  opts.MaxCostUSD,
	}
	if opts.Base != nil {
		b := opts.Base.Bundle()
		req.Base = &b
	}
	if m := opts.ExecutionModel; m != nil {
		req.ExecutionModel = &domain.ModelConfig{Provider: m.Provider, Model: m.ID}
	}
	return author.Draft(ctx, req)
}

// Bundle returns the workflow with its Workers, sorted by node order.
func (w *Workflow) Bundle() Bundle {
	b := Bundle{Workflow: w.def, Workers: []domain.Worker{}}
	seen := map[string]bool{}
	for _, n := range w.def.Nodes {
		if n.Worker == "" || seen[n.Worker] {
			continue
		}
		seen[n.Worker] = true
		b.Workers = append(b.Workers, w.workers[n.Worker])
	}
	return b
}

// Accept checks a reviewed bundle with the same checks as authoring and
// returns it as a runnable Workflow (REQ-AUTHOR-03). It does not run it.
func Accept(b Bundle) (*Workflow, error) {
	if problems := author.Check(b, author.Builtin()); len(problems) > 0 {
		return nil, fmt.Errorf("sdk: the draft is not valid:\n- %s", strings.Join(problems, "\n- "))
	}
	workers := make(map[string]domain.Worker, len(b.Workers))
	for _, w := range b.Workers {
		workers[w.ID+"@"+w.Version] = w
	}
	return &Workflow{def: b.Workflow, workers: workers}, nil
}
