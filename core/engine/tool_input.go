package engine

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/validate"
)

// placeholderRe matches a leaf value that is, in its entirety, a "${...}"
// placeholder — never an embedded/concatenated occurrence within a larger
// string (ADR 0008: deliberately minimal, no mini template engine). A
// workflow needing a composed multi-field string pushes that composition
// into a Worker's Contract output instead, and references that one field.
var placeholderRe = regexp.MustCompile(`^\$\{(.+)\}$`)

// hinted is an error that says in few words what is wrong and what the person
// can do about it.
type hinted struct {
	error
	what, fix string
}

func (h hinted) Unwrap() error { return h.error }

// resolveToolInput walks a ToolCall's Input tree, replacing whole-string
// placeholders with resolved values (REQ-WORKER-06). It recurses into maps
// and arrays; a leaf value that isn't a string (number, bool, null) is never
// a placeholder candidate and passes through unchanged.
//
// secrets accumulates resolved env values, keyed by the resolved value
// itself, mapping to the literal placeholder string that produced it — the
// caller uses this to redact those values out of anything it later emits or
// returns (see redactBytes/redactString). refHashes accumulates the content
// hash of every upstream NodeInput an artifact placeholder actually
// referenced, for NodeResult.ContextHashes — the same audit property
// REQ-CTXPOL-03 gives model-backed nodes, extended here at no extra cost.
func resolveToolInput(v any, inputs []NodeInput, wfInputs map[string]string, connectionRefs map[string]ConnectionRef, secrets map[string]string, refHashes map[string]bool) (any, error) {
	switch val := v.(type) {
	case string:
		return resolvePlaceholder(val, inputs, wfInputs, connectionRefs, secrets, refHashes)
	case map[string]any:
		out := make(map[string]any, len(val))
		for k, sub := range val {
			r, err := resolveToolInput(sub, inputs, wfInputs, connectionRefs, secrets, refHashes)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", k, err)
			}
			out[k] = r
		}
		return out, nil
	case []any:
		out := make([]any, len(val))
		for i, sub := range val {
			r, err := resolveToolInput(sub, inputs, wfInputs, connectionRefs, secrets, refHashes)
			if err != nil {
				return nil, fmt.Errorf("[%d]: %w", i, err)
			}
			out[i] = r
		}
		return out, nil
	default:
		return val, nil
	}
}

// resolvePlaceholder resolves one string leaf. A string not matching the
// whole-string placeholder pattern is literal and returned unchanged.
//
// "${env:NAME}" resolves from the OS environment at call time — never from
// the workflow definition — matching how provider API keys are already read
// (core/model/openai, core/model/anthropic): only the variable NAME ever
// appears in a definition, never a value (NFR-SEC-01).
// "${env:NAME:-}" makes that reference optional and resolves to an empty
// string when NAME is unset. This is useful for optional HTTP authorization:
// the HTTP tool omits empty-valued headers entirely.
//
// "${input:NAME}" resolves against wfInputs — the run's resolved
// Workflow.Inputs values (REQ-INPUT-01), supplied by the caller or defaulted.
// Unlike "${env:NAME}" this is not a secret and is not redacted: the whole
// point is that an audit trail can show what a run actually ran against.
//
// "${nodeID.path}" resolves against the upstream NodeInput whose FromNode is
// nodeID, via the existing dotted-path walker (LookupPath, conditional.go —
// same package, no new parsing). An empty path (no ".", e.g. "${diff}")
// returns that node's entire parsed output, per LookupPath's own contract.
func resolvePlaceholder(s string, inputs []NodeInput, wfInputs map[string]string, connectionRefs map[string]ConnectionRef, secrets map[string]string, refHashes map[string]bool) (any, error) {
	// Workflows saved before this was checked can still carry one.
	if err := validate.MixedReference(s, func(id string) bool {
		return slices.ContainsFunc(inputs, func(in NodeInput) bool { return in.FromNode == id })
	}); err != nil {
		return nil, hinted{err, "a reference is inside a longer text", "correct the step and start a new run: resuming keeps the workflow this run started with"}
	}
	m := placeholderRe.FindStringSubmatch(s)
	if m == nil {
		return s, nil
	}
	inner := m[1]

	if name, ok := strings.CutPrefix(inner, "env:"); ok {
		fallback := ""
		optional := false
		if envName, envFallback, found := strings.Cut(name, ":-"); found {
			name, fallback, optional = envName, envFallback, true
		}
		val, ok := os.LookupEnv(name)
		if !ok {
			if optional {
				return fallback, nil
			}
			// It ends in a resume: the step is right, so the UI offers no AI fix.
			return nil, hinted{
				fmt.Errorf("placeholder %q: environment variable %q is not set", s, name),
				name + " is not set",
				"save " + name + " in Settings, or set it where WEE starts, then resume the run",
			}
		}
		if val != "" {
			secrets[val] = s
		}
		return val, nil
	}

	if name, ok := strings.CutPrefix(inner, "input:"); ok {
		val, ok := wfInputs[name]
		if !ok {
			return nil, fmt.Errorf("placeholder %q: workflow input %q has no value (not declared, or not supplied)", s, name)
		}
		return val, nil
	}

	if ref, ok := strings.CutPrefix(inner, "connection:"); ok {
		id, field, found := strings.Cut(ref, ".")
		if !found || id == "" || field == "" {
			return nil, fmt.Errorf("placeholder %q: connection placeholders must be ${connection:id.field}", s)
		}
		conn, ok := connectionRefs[id]
		if !ok {
			return nil, fmt.Errorf("placeholder %q: connection %q was not resolved for this run", s, id)
		}
		switch field {
		case "id":
			return conn.ID, nil
		case "label":
			return conn.Label, nil
		case "kind":
			return conn.Kind, nil
		case "type":
			return conn.Type, nil
		case "baseUrl":
			return conn.BaseURL, nil
		case "secretEnv":
			return conn.SecretEnv, nil
		default:
			if val, ok := conn.Defaults[field]; ok {
				return val, nil
			}
			return nil, fmt.Errorf("placeholder %q: connection %q has no field/default %q", s, id, field)
		}
	}

	nodeID, path, _ := strings.Cut(inner, ".")
	for _, in := range inputs {
		if in.FromNode != nodeID {
			continue
		}
		var doc any
		if err := json.Unmarshal(in.Content, &doc); err != nil {
			return nil, fmt.Errorf("placeholder %q: upstream artifact from %q is not valid JSON: %w", s, nodeID, err)
		}
		got, found := LookupPath(doc, path)
		if !found {
			return nil, fmt.Errorf("placeholder %q: path %q not found in %q's output", s, path, nodeID)
		}
		if refHashes != nil {
			refHashes[in.Hash] = true
		}
		return got, nil
	}
	return nil, fmt.Errorf("placeholder %q: no upstream input from node %q (not wired by an edge?)", s, nodeID)
}

// redactBytes replaces every occurrence of a resolved secret value with the
// placeholder string that produced it, over raw bytes destined for an event
// payload. Narrowly scoped to this new code path — the general M2.0
// redaction pass is separate, deferred scope.
func redactBytes(b []byte, secrets map[string]string) []byte {
	for val, ref := range secrets {
		if val == "" {
			continue
		}
		b = bytes.ReplaceAll(b, []byte(val), []byte(ref))
		// Binary output is recorded in base64, where a value reads in one of
		// three ways, by where it starts. The characters at its ends also hold
		// bits of the bytes around it, so they stay out.
		for shift := range 3 {
			encoded := base64.RawStdEncoding.EncodeToString(append(make([]byte, shift), val...))
			inside := encoded[(shift*8+5)/6 : (shift+len(val))*8/6]
			// A shorter one could be there by chance.
			if len(inside) >= 8 {
				b = bytes.ReplaceAll(b, []byte(inside), []byte(ref))
			}
		}
	}
	return b
}

// redactString is the same substitution over plain text (error strings).
func redactString(s string, secrets map[string]string) string {
	for val, ref := range secrets {
		if val == "" {
			continue
		}
		s = strings.ReplaceAll(s, val, ref)
	}
	return s
}
