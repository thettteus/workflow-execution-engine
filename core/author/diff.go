package author

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"sort"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/tool/filesystem"
	"github.com/thettteus/workflow-execution-engine/core/tool/git"
	"github.com/thettteus/workflow-execution-engine/core/tool/http"
	"github.com/thettteus/workflow-execution-engine/core/tool/terminal"
)

// Concerns a reviewer must see first (REQ-AUTHOR-02).
const (
	ConcernBudget   = "budget"
	ConcernTool     = "tool"
	ConcernApproval = "approval"
	ConcernModel    = "model"
)

// Change is one structural difference between the base and the draft.
type Change struct {
	Op      string `json:"op"`     // added, removed or changed
	Target  string `json:"target"` // e.g. "node classify", "worker x@0.1.0", "budget"
	Concern string `json:"concern,omitempty"`
	Detail  string `json:"detail,omitempty"`
	// Before and After carry a Worker's own text, one entry per line item, so a
	// reviewer reads the instructions and criteria and not only that they changed.
	Before []string `json:"before,omitempty"`
	After  []string `json:"after,omitempty"`
}

// Builtin is the catalog of the built-in tools. The filesystem entry's root
// does not exist, so describing a write never reads a real file.
func Builtin() []Tool {
	return []Tool{
		ToolOf(filesystem.New("/nonexistent/wee-author")),
		ToolOf(git.New("", 0)),
		ToolOf(http.New(nil, nil)),
		ToolOf(terminal.New("", nil, 0, "")),
	}
}

// Diff lists what the draft changes against base, budget, tool, approval and
// model changes first. A nil base lists everything in the draft as added.
func Diff(base *Bundle, draft Bundle, tools []Tool) []Change {
	var b Bundle
	if base != nil {
		b = *base
	}
	var out []Change
	add := func(op, target, concern, detail string) {
		out = append(out, Change{Op: op, Target: target, Concern: concern, Detail: detail})
	}

	if base == nil || b.Workflow.Budget != draft.Workflow.Budget {
		add(opFor(base == nil), "budget", ConcernBudget, budgetText(b.Workflow.Budget, draft.Workflow.Budget, base == nil))
	}

	oldNodes := map[string]domain.Node{}
	for _, n := range b.Workflow.Nodes {
		oldNodes[n.ID] = n
	}
	newNodes := map[string]bool{}
	for _, n := range draft.Workflow.Nodes {
		newNodes[n.ID] = true
		old, existed := oldNodes[n.ID]
		if existed && reflect.DeepEqual(old, n) {
			continue
		}
		op := opFor(!existed)
		target := "node " + n.ID
		if n.Tool == nil {
			add(op, target, "", "AI step "+n.Worker)
			continue
		}
		if !existed || old.Tool == nil || old.Tool.ToolName != n.Tool.ToolName {
			add(op, target, ConcernTool, "uses "+n.Tool.ToolName)
		} else {
			add(op, target, "", n.Tool.ToolName+" input changed")
		}
		if summary, ok := asksApproval(n, tools); ok {
			add(op, target, ConcernApproval, "asks for approval before it runs: "+summary)
		}
	}
	for _, n := range b.Workflow.Nodes {
		if !newNodes[n.ID] {
			concern := ""
			if _, ok := asksApproval(n, tools); ok {
				concern = ConcernApproval
			}
			add("removed", "node "+n.ID, concern, "")
		}
	}

	oldWorkers := map[string]domain.Worker{}
	for _, w := range b.Workers {
		oldWorkers[w.ID] = w
	}
	newWorkers := map[string]bool{}
	for _, w := range draft.Workers {
		newWorkers[w.ID] = true
		old, existed := oldWorkers[w.ID]
		target := "worker " + w.ID + "@" + w.Version
		if !existed {
			add("added", target, ConcernModel, w.Model.Provider+":"+w.Model.Model)
			if len(w.Tools) > 0 {
				add("added", target, ConcernTool, fmt.Sprint("tools ", w.Tools))
			}
			out = append(out, textChanges("added", target, domain.Worker{}, w)...)
			continue
		}
		if reflect.DeepEqual(old, w) {
			continue
		}
		if !reflect.DeepEqual(old.Model, w.Model) {
			add("changed", target, ConcernModel, fmt.Sprintf("%s:%s → %s:%s", old.Model.Provider, old.Model.Model, w.Model.Provider, w.Model.Model))
		}
		if !reflect.DeepEqual(old.Tools, w.Tools) {
			add("changed", target, ConcernTool, fmt.Sprintf("tools %v → %v", old.Tools, w.Tools))
		}
		out = append(out, textChanges("changed", target, old, w)...)
		old.Model, old.Tools, old.Version = w.Model, w.Tools, w.Version
		old.Objective, old.Constraints = w.Objective, w.Constraints
		old.Contract.Goal, old.Contract.Rules = w.Contract.Goal, w.Contract.Rules
		old.Contract.SuccessCriteria, old.Contract.OutputSchema = w.Contract.SuccessCriteria, w.Contract.OutputSchema
		if !reflect.DeepEqual(old, w) {
			add("changed", target, "", "other settings changed")
		}
	}
	for _, w := range b.Workers {
		if !newWorkers[w.ID] {
			add("removed", "worker "+w.ID+"@"+w.Version, "", "")
		}
	}

	if !reflect.DeepEqual(b.Workflow.Edges, draft.Workflow.Edges) {
		add(opFor(base == nil), "edges", "", fmt.Sprintf("%d edge(s)", len(draft.Workflow.Edges)))
	}
	if !reflect.DeepEqual(b.Workflow.Inputs, draft.Workflow.Inputs) {
		add(opFor(base == nil), "inputs", "", fmt.Sprintf("%d input(s)", len(draft.Workflow.Inputs)))
	}

	sort.SliceStable(out, func(i, j int) bool { return out[i].Concern != "" && out[j].Concern == "" })
	return out
}

// textChanges lists the parts of a Worker the model reads, where they differ.
func textChanges(op, target string, old, cur domain.Worker) []Change {
	one := func(s string) []string {
		if s == "" {
			return nil
		}
		return []string{s}
	}
	schema := func(m map[string]any) []string {
		if m == nil {
			return nil
		}
		raw, _ := json.Marshal(m)
		return one(string(raw))
	}
	var out []Change
	for _, f := range []struct {
		name          string
		before, after []string
	}{
		{"instructions", one(old.Objective), one(cur.Objective)},
		{"constraints", old.Constraints, cur.Constraints},
		{"goal", one(old.Contract.Goal), one(cur.Contract.Goal)},
		{"rules", old.Contract.Rules, cur.Contract.Rules},
		{"success criteria", old.Contract.SuccessCriteria, cur.Contract.SuccessCriteria},
		{"output format", schema(old.Contract.OutputSchema), schema(cur.Contract.OutputSchema)},
	} {
		if !slices.Equal(f.before, f.after) {
			out = append(out, Change{Op: op, Target: target, Detail: f.name, Before: f.before, After: f.after})
		}
	}
	return out
}

func opFor(added bool) string {
	if added {
		return "added"
	}
	return "changed"
}

func budgetText(old, cur domain.Budget, added bool) string {
	now := fmt.Sprintf("maxCostUsd %g, maxTokens %d, maxDurationMs %d, maxRetriesPerNode %d", cur.MaxCostUSD, cur.MaxTokens, cur.MaxDurationMs, cur.MaxRetriesPerNode)
	if added {
		return now
	}
	return fmt.Sprintf("maxCostUsd %g, maxTokens %d, maxDurationMs %d, maxRetriesPerNode %d → %s", old.MaxCostUSD, old.MaxTokens, old.MaxDurationMs, old.MaxRetriesPerNode, now)
}

// asksApproval reports whether the engine would pause this tool step for a
// person (ADR 0016). An input it cannot describe counts as asking.
func asksApproval(n domain.Node, tools []Tool) (string, bool) {
	if n.Tool == nil {
		return "", false
	}
	for _, t := range tools {
		if t.Name != n.Tool.ToolName || t.Describe == nil {
			continue
		}
		in, _ := json.Marshal(n.Tool.Input)
		m, err := t.Describe(in)
		if err != nil {
			return n.Tool.ToolName, true
		}
		return m.Summary, m.Mutating
	}
	return "", false
}
