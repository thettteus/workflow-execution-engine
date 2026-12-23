package author

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"sync"

	"github.com/thettteus/workflow-execution-engine/core/registry"
	"github.com/thettteus/workflow-execution-engine/core/validate"
)

// minTokensPerAIStep is the smallest workflow token budget per AI step that
// leaves room for one model call and a retry.
const minTokensPerAIStep = 1000

var nodeRefRe = regexp.MustCompile(`^\$\{([^:{}.]+)\.([^.{}]+)[^{}]*\}$`)

var safeID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]*$`)

var validator = sync.OnceValues(validate.NewValidator)

// Check runs the checks of a manual workflow plus the authoring checks of
// ADR 0024 and returns one actionable line per problem. Empty means valid.
func Check(b Bundle, tools []Tool) []string {
	var out []string
	add := func(format string, args ...any) { out = append(out, fmt.Sprintf(format, args...)) }

	v, err := validator()
	if err != nil {
		return []string{err.Error()}
	}
	wf := b.Workflow
	if err := v.Validate(validate.KindWorkflow, &wf, nil); err != nil {
		add("workflow: %v", err)
	} else if err := validate.Graph(&wf, nil); err != nil {
		add("graph: %v", err)
	}

	reg := registry.New()
	outputs := map[string]map[string]any{} // worker ref → outputSchema properties
	for _, w := range b.Workers {
		ref := w.ID + "@" + w.Version
		if !safeID.MatchString(w.ID) {
			add("worker %s: id must be letters, digits, '-' or '_', because it names the Worker file", ref)
			continue
		}
		if err := v.Validate(validate.KindWorker, &w, nil); err != nil {
			add("worker %s: %v", ref, err)
			continue
		}
		if _, err := validate.CompileSchema(w.Contract.OutputSchema); err != nil {
			add("worker %s: outputSchema: %v", ref, err)
		}
		if err := reg.RegisterWorker(w); err != nil {
			add("worker %s: %v", ref, err)
			continue
		}
		props, _ := w.Contract.OutputSchema["properties"].(map[string]any)
		outputs[ref] = props
	}

	byName := map[string]Tool{}
	for _, t := range tools {
		byName[t.Name] = t
	}
	known := make([]string, 0, len(tools))
	for _, t := range tools {
		known = append(known, t.Name)
	}
	nodes := map[string]string{} // node id → worker ref ("" for tool steps)
	for _, n := range wf.Nodes {
		nodes[n.ID] = n.Worker
	}
	parents := map[string]map[string]bool{}
	for _, e := range wf.Edges {
		if parents[e.To] == nil {
			parents[e.To] = map[string]bool{}
		}
		parents[e.To][e.From] = true
	}

	aiSteps := 0
	for _, n := range wf.Nodes {
		switch {
		case n.Worker != "":
			aiSteps++
			if _, ok := reg.Lookup(n.Worker); !ok {
				add("node %s: worker %q is not in the bundle's workers", n.ID, n.Worker)
			}
		case n.Tool != nil:
			t, ok := byName[n.Tool.ToolName]
			if !ok {
				add("node %s: unknown tool %q; use one of %s", n.ID, n.Tool.ToolName, strings.Join(known, ", "))
				break
			}
			if n.Tool.ToolName == "terminal" {
				cmd, _ := n.Tool.Input["command"].(string)
				if strings.ContainsAny(strings.TrimSpace(cmd), " \t") {
					add("node %s: terminal command %q must be one program name; put its arguments in args", n.ID, cmd)
				}
				if looksLikeApproval(n.ID + fmt.Sprint(n.Tool.Input)) {
					add("node %s: looks like an approval step but only runs a command; WEE asks a person before any step that writes, runs a command or sends a request, so remove it", n.ID)
				}
			}
			in, _ := json.Marshal(n.Tool.Input)
			if cs, err := validate.CompileSchemaBytes(t.InputSchema); err == nil && !strings.Contains(string(in), "${") {
				if err := cs.ValidateBytes(in); err != nil {
					add("node %s: %s input: %v", n.ID, t.Name, err)
				}
			}
			walkStrings(n.Tool.Input, func(s string) {
				m := nodeRefRe.FindStringSubmatch(s)
				if m == nil {
					return
				}
				from, field := m[1], m[2]
				ref, exists := nodes[from]
				switch {
				case !exists:
					add("node %s: %s refers to step %q, which does not exist", n.ID, s, from)
				case !parents[n.ID][from]:
					add("node %s: %s needs an edge from %q to %q", n.ID, s, from, n.ID)
				case ref != "" && outputs[ref] != nil && outputs[ref][field] == nil:
					add("node %s: %s refers to field %q, which %s's outputSchema does not define", n.ID, s, field, ref)
				}
			})
		}
	}
	if aiSteps > 0 && wf.Budget.MaxTokens > 0 && wf.Budget.MaxTokens < int64(aiSteps*minTokensPerAIStep) {
		add("workflow budget: maxTokens %d is too low for %d AI step(s); allow at least %d", wf.Budget.MaxTokens, aiSteps, aiSteps*minTokensPerAIStep)
	}
	return out
}

func looksLikeApproval(s string) bool {
	return strings.Contains(strings.ToLower(s), "approv")
}

func walkStrings(v any, f func(string)) {
	switch x := v.(type) {
	case string:
		f(x)
	case map[string]any:
		for _, sub := range x {
			walkStrings(sub, f)
		}
	case []any:
		for _, sub := range x {
			walkStrings(sub, f)
		}
	}
}
