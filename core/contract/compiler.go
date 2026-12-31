// Package contract compiles a Worker + its resolved context into model messages
// and enforces the Worker's output against its Contract's schema. A Contract is
// enforced, not suggested (spec/contracts.md): output that fails its schema
// never reaches a downstream node.
//
// Message construction (compiler.go) is internal plumbing — the one and only
// place in the codebase model-input text is built — and is never surfaced as a
// user-facing concept (PRIN-04).
package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/policy"
)

// Compile turns a Worker, its policy-resolved context, and optional retry
// feedback into the ordered messages for one model call (REQ-CONTRACT-01
// plumbing, REQ-CTXPOL-01). It is deterministic and side-effect free.
//
// The system message states the role and the enforced contract (including the
// required output schema); one user message carries exactly the admitted context
// items. On a contract-violation retry, feedback is the validation errors and
// only the errors — appended as a short corrective message, never a re-inflated
// copy of the context (PRIN-05, delta feedback).
func Compile(w domain.Worker, context []policy.Item, feedback string) []model.Message {
	msgs := []model.Message{{Role: model.RoleSystem, Content: buildSystem(w)}}

	if len(context) > 0 {
		msgs = append(msgs, model.Message{Role: model.RoleUser, Content: buildContext(context)})
	}

	if feedback != "" {
		var b strings.Builder
		b.WriteString("Your previous output did not satisfy the required schema. ")
		b.WriteString("Fix only these problems and return the full corrected JSON object:\n")
		b.WriteString(feedback)
		msgs = append(msgs, model.Message{Role: model.RoleUser, Content: b.String()})
	}

	return msgs
}

func buildSystem(w domain.Worker) string {
	var b strings.Builder
	if w.Objective != "" {
		fmt.Fprintf(&b, "Objective: %s\n", w.Objective)
	}
	writeBullets(&b, "Constraints", w.Constraints)

	c := w.Contract
	if c.Goal != "" {
		fmt.Fprintf(&b, "Goal: %s\n", c.Goal)
	}
	writeBullets(&b, "Rules", c.Rules)
	writeBullets(&b, "Success criteria", c.SuccessCriteria)

	b.WriteString("\nRespond with a single JSON object and nothing else. ")
	b.WriteString("It must conform exactly to this JSON Schema:\n")
	if schema, err := json.Marshal(c.OutputSchema); err == nil {
		b.Write(schema)
	}
	return b.String()
}

// partStart begins the line above each part of the context.
const partStart = "--- from "

func buildContext(items []policy.Item) string {
	var b strings.Builder
	b.WriteString("Context (exactly the artifacts your policy admits):\n")
	for _, it := range items {
		fmt.Fprintf(&b, "\n"+partStart+"%q (%s) ---\n", it.FromNode, it.Type)
		b.Write(asText(sendOnce(it.Content)))
		b.WriteString("\n")
	}
	return b.String()
}

// asText writes the texts of an output that have more than one line as they are,
// under the other fields (REQ-CTXPOL-05). Inside JSON a document is one long line
// of escaped characters, which costs more and which a small model reads badly.
// A text with a line that looks like the start of another part stays in JSON.
func asText(content []byte) []byte {
	var output map[string]json.RawMessage
	if !bytes.Contains(content, []byte(`\n`)) || json.Unmarshal(content, &output) != nil {
		return content
	}
	var texts bytes.Buffer
	for _, name := range slices.Sorted(maps.Keys(output)) {
		var text string
		if json.Unmarshal(output[name], &text) != nil || !strings.Contains(strings.TrimSpace(text), "\n") {
			continue
		}
		if strings.HasPrefix(text, partStart) || strings.Contains(text, "\n"+partStart) || strings.Contains(text, "\r") {
			continue
		}
		fmt.Fprintf(&texts, "\n%s:\n%s", name, text)
		delete(output, name)
	}
	if texts.Len() == 0 {
		return content
	}
	if len(output) == 0 {
		return bytes.TrimPrefix(texts.Bytes(), []byte("\n"))
	}
	rest, err := oneLine(output)
	if err != nil {
		return content
	}
	return append(rest, texts.Bytes()...)
}

func oneLine(v any) ([]byte, error) {
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	enc.SetEscapeHTML(false)
	err := enc.Encode(v)
	return bytes.TrimSpace(out.Bytes()), err
}

// sendOnce leaves bodyJson out of a web response when body already says the same
// value (REQ-CTXPOL-04). body stays because it is the exact text: a step that
// corrects a file needs its formatting. The stored output does not change.
func sendOnce(content []byte) []byte {
	if !bytes.Contains(content, []byte(`"bodyJson"`)) {
		return content
	}
	var output map[string]json.RawMessage
	var body string
	if json.Unmarshal(content, &output) != nil || json.Unmarshal(output["body"], &body) != nil {
		return content
	}
	text, ok := decode([]byte(body))
	parsed, parsedOK := decode(output["bodyJson"])
	if !ok || !parsedOK || !reflect.DeepEqual(text, parsed) {
		return content
	}
	delete(output, "bodyJson")
	out, err := oneLine(output)
	if err != nil {
		return content
	}
	return out
}

// decode reads one JSON value and keeps its numbers exact.
func decode(raw []byte) (any, bool) {
	if !json.Valid(raw) {
		return nil, false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	err := dec.Decode(&v)
	return v, err == nil
}

func writeBullets(b *strings.Builder, heading string, items []string) {
	if len(items) == 0 {
		return
	}
	fmt.Fprintf(b, "%s:\n", heading)
	for _, it := range items {
		fmt.Fprintf(b, "  - %s\n", it)
	}
}
