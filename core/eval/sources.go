package eval

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"

	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/store"
)

// Source is a Worker version a workspace can evaluate: what Run would find
// for it, so a caller can choose the Worker, reference, and fields to compare.
type Source struct {
	Worker string `json:"worker"`
	// Invocations counts recorded successful invocations; Inputs counts the
	// distinct inputs among them, which is how many cases Run would compare.
	Invocations int `json:"invocations"`
	Inputs      int `json:"inputs"`
	// References names each model that answered, as provider:model.
	References []string `json:"references"`
	// Fields are the top-level properties of the Worker's output schema;
	// Comparable are those holding one value (an enum, string, number, or
	// boolean), the ones two answers can sensibly be equal on.
	Fields     []string `json:"fields"`
	Comparable []string `json:"comparable"`
	// Objective is the Worker's own description of its job; Steps name where
	// it ran, as "workflow / node", so a person recognises it from the canvas.
	Objective string   `json:"objective,omitempty"`
	Steps     []string `json:"steps"`
}

// Sources lists the Worker versions with at least one recorded successful
// invocation in workspace, by Worker ref.
func Sources(workspace string) ([]Source, error) {
	entries, err := os.ReadDir(filepath.Join(workspace, "executions"))
	if errors.Is(err, fs.ErrNotExist) {
		return []Source{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("eval: list executions: %w", err)
	}
	log, st := eventlog.New(workspace), store.New(workspace)
	refs := map[string][]string{} // worker ref -> output fields
	scalar := map[string][]string{}
	objectives := map[string]string{}
	steps := map[string]map[string]bool{}
	for _, e := range entries {
		var snap engine.Snapshot
		if !e.IsDir() || log.ReadSnapshot(e.Name(), &snap) != nil {
			continue
		}
		for _, n := range snap.Workflow.Nodes {
			if steps[n.Worker] == nil {
				steps[n.Worker] = map[string]bool{}
			}
			steps[n.Worker][snap.Workflow.ID+" / "+n.ID] = true
		}
		for ref, w := range snap.Workers {
			if _, ok := refs[ref]; ok {
				continue
			}
			objectives[ref] = w.Objective
			props, _ := w.Contract.OutputSchema["properties"].(map[string]any)
			fields := make([]string, 0, len(props))
			for k := range props {
				fields = append(fields, k)
			}
			sort.Strings(fields)
			refs[ref] = fields
			scalar[ref] = []string{}
			for _, k := range fields {
				if isScalar(props[k]) {
					scalar[ref] = append(scalar[ref], k)
				}
			}
		}
	}
	out := []Source{}
	for ref, fields := range refs {
		cases, _, err := recorded(log, st, workspace, ref)
		if err != nil {
			return nil, err
		}
		if len(cases) == 0 {
			continue
		}
		models, inputs := map[string]bool{}, map[string]bool{}
		for _, c := range cases {
			models[c.reference], inputs[c.key] = true, true
		}
		names := make([]string, 0, len(models))
		for m := range models {
			names = append(names, m)
		}
		sort.Strings(names)
		where := make([]string, 0, len(steps[ref]))
		for st := range steps[ref] {
			where = append(where, st)
		}
		sort.Strings(where)
		out = append(out, Source{Worker: ref, Invocations: len(cases), Inputs: len(inputs), References: names, Fields: fields, Comparable: scalar[ref], Objective: objectives[ref], Steps: where})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Worker < out[j].Worker })
	return out, nil
}

// isScalar reports whether a property schema holds one value: an enum or a
// string, number, integer, or boolean.
func isScalar(schema any) bool {
	m, _ := schema.(map[string]any)
	if _, ok := m["enum"]; ok {
		return true
	}
	switch m["type"] {
	case "string", "number", "integer", "boolean":
		return true
	}
	return false
}
