// Package author drafts and revises workflow definitions from a description
// (spec/authoring.md, ADR 0024). The model returns a full bundle, a workflow and
// the Workers it uses; WEE checks it and computes the diff against the base.
//
// Authoring has no authority (REQ-AUTHOR-04): Draft receives a model client, a
// budget, the description, an optional base bundle and a tool catalog that
// carries only names, input schemas and mutation descriptions. It never sees a
// scheduler, a tool that can execute, credentials or approvals, and it writes
// nothing. Saving and running are separate requests.
package author

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/contract"
	"github.com/thettteus/workflow-execution-engine/core/cost"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/policy"
	"github.com/thettteus/workflow-execution-engine/core/tool"
)

// bundleSchema is the workflow and Worker formats inlined into one schema the
// model can read, because contracts do not resolve the wee.dev $refs. Lists a
// model tends to omit are optional here and default to empty before the real
// schemas run (ADR 0024).
//
//go:embed bundle.schema.json
var bundleSchema []byte

// Bundle is one workflow and the Workers its AI steps reference, in the same
// shape as the workflow and Worker files.
type Bundle struct {
	Workflow domain.Workflow `json:"workflow"`
	Workers  []domain.Worker `json:"workers"`
}

// Tool is what authoring knows about a tool: its name, its input schema, and
// whether an input would change something. It has no way to execute.
type Tool struct {
	Name        string
	InputSchema []byte
	Describe    func(input json.RawMessage) (tool.Mutation, error)
}

// ToolOf copies the catalog entry of t, dropping everything that executes.
func ToolOf(t tool.Tool) Tool {
	out := Tool{Name: t.Name(), InputSchema: t.InputSchema()}
	if d, ok := t.(tool.MutationDescriber); ok {
		out.Describe = d.DescribeMutation
	}
	return out
}

// Request is one authoring call. Model and budget belong to authoring only; the
// models in the draft are execution choices (REQ-AUTHOR-05).
type Request struct {
	Description string
	// Base is the version being revised. Nil drafts a new workflow.
	Base *Bundle
	// Current is an unsaved draft to keep revising. The model starts from it;
	// Changes still compare with Base, because that is what saving replaces.
	Current *Bundle
	// Connection names the configured connection Client was built from. It is
	// recorded, never resolved here.
	Connection string
	Model      domain.ModelConfig
	Client     model.Provider
	Tools      []Tool
	// ExecutionModel is suggested for new AI steps. Empty leaves the choice to
	// the description or the base version.
	ExecutionModel *domain.ModelConfig
	// MaxTokens and MaxCostUSD bound the authoring calls; at least one is required.
	MaxTokens   int64
	MaxCostUSD  float64
	MaxAttempts int
}

// Provenance records how a draft was made, without secrets (REQ-AUTHOR-05).
type Provenance struct {
	Connection      string  `json:"connection,omitempty"`
	Provider        string  `json:"provider"`
	Model           string  `json:"model"`
	Attempts        int     `json:"attempts"`
	InputTokens     int64   `json:"inputTokens"`
	OutputTokens    int64   `json:"outputTokens"`
	CostUSD         float64 `json:"costUsd"`
	BaseHash        string  `json:"baseHash,omitempty"`
	DescriptionHash string  `json:"descriptionHash"`
}

// Result is a draft with everything a reviewer needs. Draft is nil when no
// attempt produced a bundle; Problems is empty only for a draft WEE accepts.
type Result struct {
	Draft      *Bundle    `json:"draft,omitempty"`
	Problems   []string   `json:"problems,omitempty"`
	Changes    []Change   `json:"changes,omitempty"`
	Provenance Provenance `json:"provenance"`
}

// Valid reports whether the draft passed every check.
func (r Result) Valid() bool { return r.Draft != nil && len(r.Problems) == 0 }

// ErrNoBudget means the request set no authoring budget.
var ErrNoBudget = errors.New("author: set an authoring budget (maxTokens or maxCostUsd)")

// Draft asks the model for a bundle, checks it, and feeds problems back until
// the draft passes, the attempts run out, or the budget is spent.
func Draft(ctx context.Context, req Request) (Result, error) {
	if strings.TrimSpace(req.Description) == "" {
		return Result{}, errors.New("author: describe the process or the change")
	}
	if req.MaxTokens <= 0 && req.MaxCostUSD <= 0 {
		return Result{}, ErrNoBudget
	}
	if req.Client == nil || req.Model.Model == "" {
		return Result{}, errors.New("author: choose an authoring model")
	}
	attempts := req.MaxAttempts
	if attempts <= 0 {
		attempts = 3
	}

	res := Result{Provenance: Provenance{
		Connection:      req.Connection,
		Provider:        req.Model.Provider,
		Model:           req.Model.Model,
		DescriptionHash: canonical.HashBytes([]byte(req.Description)),
	}}
	items := []policy.Item{{FromNode: "description", Type: domain.ArtifactMarkdown, Content: []byte(req.Description)}}
	if req.Base != nil {
		base := *req.Base
		hash, err := canonical.Hash(base)
		if err != nil {
			return Result{}, fmt.Errorf("author: hash base: %w", err)
		}
		res.Provenance.BaseHash = hash
	}
	if from := req.revises(); from != nil {
		raw, err := json.Marshal(from)
		if err != nil {
			return Result{}, fmt.Errorf("author: encode base: %w", err)
		}
		items = append(items, policy.Item{FromNode: "base version", Type: domain.ArtifactJSON, Content: raw})
	}
	w, err := authorWorker(req)
	if err != nil {
		return Result{}, err
	}

	feedback := ""
	for i := 0; i < attempts && !spent(req, res.Provenance); i++ {
		resp, err := req.Client.Complete(ctx, contract.Compile(w, items, feedback), model.Params{Model: req.Model.Model, Extra: req.Model.Params})
		if err != nil {
			return res, fmt.Errorf("author: model call: %w", err)
		}
		p := &res.Provenance
		p.Attempts++
		p.InputTokens += resp.InputTokens
		p.OutputTokens += resp.OutputTokens
		p.CostUSD += cost.Compute(req.Model.Provider, req.Model.Model, resp.InputTokens, resp.OutputTokens)

		if err := contract.Enforce(w.Contract, []byte(resp.Content)); err != nil {
			var v *contract.ViolationError
			if !errors.As(err, &v) {
				return res, err
			}
			res.Problems, feedback = []string{v.Feedback}, v.Feedback
			continue
		}
		var b Bundle
		if err := json.Unmarshal([]byte(resp.Content), &b); err != nil {
			res.Problems, feedback = []string{err.Error()}, err.Error()
			continue
		}
		defaultLists(&b)
		res.Draft, res.Problems = &b, Check(b, req.Tools)
		if len(res.Problems) == 0 {
			break
		}
		feedback = "- " + strings.Join(res.Problems, "\n- ")
	}
	if res.Draft != nil {
		res.Changes = Diff(req.Base, *res.Draft, req.Tools)
	}
	return res, nil
}

// revises is the bundle the model starts from, nil for a new workflow.
func (r Request) revises() *Bundle {
	if r.Current != nil {
		return r.Current
	}
	return r.Base
}

func spent(req Request, p Provenance) bool {
	used := p.InputTokens + p.OutputTokens
	return (req.MaxTokens > 0 && used >= req.MaxTokens) || (req.MaxCostUSD > 0 && p.CostUSD >= req.MaxCostUSD)
}

// defaultLists spells omitted lists as empty, as the Worker files do.
func defaultLists(b *Bundle) {
	if b.Workflow.Nodes == nil {
		b.Workflow.Nodes = []domain.Node{}
	}
	if b.Workflow.Edges == nil {
		b.Workflow.Edges = []domain.Edge{}
	}
	for i := range b.Workers {
		w := &b.Workers[i]
		for _, l := range []*[]string{&w.Constraints, &w.Tools, &w.Contract.Rules, &w.Contract.SuccessCriteria} {
			if *l == nil {
				*l = []string{}
			}
		}
	}
}

const example = `{"workflow":{"id":"issue-triage","version":"0.1.0","nodes":[{"id":"read-issue","tool":{"toolName":"filesystem","input":{"op":"read","path":"${input:issueFile}"}}},{"id":"classify","worker":"issue-classifier@0.1.0"},{"id":"save-label","tool":{"toolName":"filesystem","input":{"op":"write","path":"triage-label.txt","content":"${classify.label}"}}}],"edges":[{"from":"read-issue","to":"classify"},{"from":"classify","to":"save-label"}],"inputs":[{"name":"issueFile","required":true}],"budget":{"maxCostUsd":0.05,"maxTokens":8000,"maxDurationMs":60000,"maxRetriesPerNode":1}},"workers":[{"id":"issue-classifier","version":"0.1.0","objective":"Classify the issue in the preceding step's output.","constraints":["Return exactly one label."],"tools":[],"contextPolicy":{"mode":"parent-only"},"contract":{"goal":"Return the issue classification.","rules":["Use other when the issue fits none of the labels."],"outputSchema":{"type":"object","additionalProperties":false,"required":["label"],"properties":{"label":{"type":"string","enum":["bug","feature","docs","other"]}}},"successCriteria":["The label matches the main request in the issue, not a side comment."],"maxRetries":1},"model":{"provider":"openai","model":"gpt-4.1-mini"}}]}`

// authorWorker is the authoring role. It exists only in memory: it is never
// registered, cached or run by the engine.
func authorWorker(req Request) (domain.Worker, error) {
	var schema map[string]any
	if err := json.Unmarshal(bundleSchema, &schema); err != nil {
		return domain.Worker{}, fmt.Errorf("author: bundle schema: %w", err)
	}
	var names, schemas []string
	for _, t := range req.Tools {
		names = append(names, t.Name)
		schemas = append(schemas, fmt.Sprintf("%s input schema: %s", t.Name, strings.Join(strings.Fields(string(t.InputSchema)), " ")))
	}
	objective := "Turn the process in the description into a WEE workflow bundle: one workflow and the Worker definitions its AI steps reference."
	if req.revises() != nil {
		objective = "Revise the base version as the description asks and return the whole revised bundle. Keep every node, Worker, model, budget and tool the description does not ask to change exactly as it is."
	}
	c := []string{
		`A node has either "worker" (an AI step: "id@version" of a Worker in "workers") or "tool" (a tool step), never both.`,
		fmt.Sprintf("Only these tools exist: %s. A tool step's input must match its schema: %s", strings.Join(names, ", "), strings.Join(schemas, " | ")),
		"A terminal step's command is one program name, such as go; put every argument in args.",
		"Reference a workflow input as ${input:name} and declare it in workflow.inputs. Reference a field of an earlier step's output as ${nodeId.field}; that field must be in the producing Worker's outputSchema, and an edge must go from that step to this one.",
		"Every edge connects existing node ids, and the graph has no cycle.",
		"Each Worker has a contract.outputSchema: a JSON Schema object with required fields.",
		"Give every new Worker a specific objective, the rules its output must follow, and at least one success criterion a person can check by reading the output. Do not restate the outputSchema.",
		fmt.Sprintf("Set workflow.budget sized to the process: at least %d maxTokens per AI step.", minTokensPerAIStep),
		"Do not add approval steps. WEE asks a person to approve every step that writes files, runs a command or sends a request before it runs.",
		"Never write credentials. Reference a secret as ${env:NAME}.",
		"Example bundle: " + example,
	}
	if m := req.ExecutionModel; m != nil {
		c = append(c, fmt.Sprintf("New AI steps use model {\"provider\":%q,\"model\":%q} unless the description names another.", m.Provider, m.Model))
	}
	return domain.Worker{
		ID:            "workflow-author",
		Version:       "0.1.0",
		Objective:     objective,
		Constraints:   c,
		Tools:         []string{},
		ContextPolicy: domain.ContextPolicy{Mode: domain.ContextFull},
		Contract: domain.Contract{
			Goal:            "Return a complete bundle for the described process.",
			Rules:           []string{"Return only the JSON bundle."},
			OutputSchema:    schema,
			SuccessCriteria: []string{"Every step the description asks for is a node."},
		},
		Model: req.Model,
	}, nil
}
