package engine

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/contract"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/store"
	"github.com/thettteus/workflow-execution-engine/core/tool"
)

var (
	ErrApprovalRequired = errors.New("engine: approval required")
	ErrApprovalRejected = errors.New("engine: approval rejected")
)

// Approval.Status values.
const (
	approvalPending  = "pending"
	approvalGranted  = "granted"
	approvalRejected = "rejected"
	// approvalChangesRequested makes an unchanged proposal ask again (ADR 0019).
	approvalChangesRequested = "changes-requested"
)

// MaxRevisionRounds is how many change requests one execution accepts per
// revision target before only approve and reject remain (ADR 0019).
const MaxRevisionRounds = 3

type approvalRequiredError struct {
	CheckpointID string
	NodeID       string
	Tool         string
	Mutation     tool.Mutation
}

func (e approvalRequiredError) Error() string {
	return fmt.Sprintf("%v: node %q requires approval for %s", ErrApprovalRequired, e.NodeID, e.Mutation.Operation)
}

func (e approvalRequiredError) Unwrap() error { return ErrApprovalRequired }

type approvalRejectedError struct {
	CheckpointID string
	NodeID       string
	Tool         string
}

func (e approvalRejectedError) Error() string {
	return fmt.Sprintf("%v: node %q checkpoint %s was rejected", ErrApprovalRejected, e.NodeID, e.CheckpointID)
}

func (e approvalRejectedError) Unwrap() error { return ErrApprovalRejected }

func checkpointID(execID, nodeID, toolName string, mutation tool.Mutation, redactedInput []byte) (string, error) {
	return canonical.Hash(map[string]any{
		"executionId": execID,
		"nodeId":      nodeID,
		"tool":        toolName,
		"operation":   mutation.Operation,
		"input":       string(redactedInput),
	})
}

// Standing is an approval that also answers in later runs (ADR 0027): the run a
// person gave it in, and when.
type Standing struct {
	ExecutionID string    `json:"executionId"`
	ApprovedAt  time.Time `json:"approvedAt"`
}

// standingKey identifies what a standing approval covers: one node doing one
// operation with one input. The text a write carries is left out, so a new text
// for the same file is covered and another file is not.
func standingKey(nodeID, toolName string, mutation tool.Mutation, redactedInput []byte) (string, error) {
	var input map[string]json.RawMessage
	if err := json.Unmarshal(redactedInput, &input); err != nil {
		return "", err
	}
	delete(input, mutation.Text)
	return canonical.Hash(map[string]any{
		"nodeId":    nodeID,
		"tool":      toolName,
		"operation": mutation.Operation,
		"input":     input,
	})
}

// sentBack says whether a person refused or returned nodeID's proposal in this
// run. Its next one comes back to them, whatever stands.
func sentBack(approvals map[string]Approval, nodeID string) bool {
	for _, a := range approvals {
		if a.NodeID == nodeID && (a.Status == approvalRejected || a.Status == approvalChangesRequested) {
			return true
		}
	}
	return false
}

// RevisionTarget names the Worker node that re-runs when a reviewer requests
// changes at nodeID's checkpoint (ADR 0019): the node's revise field, or else
// its only direct upstream Worker node. ok is false when there is none or more
// than one; the checkpoint then offers only approve and reject.
func RevisionTarget(wf *domain.Workflow, nodeID string) (string, bool) {
	n, ok := nodeByID(wf, nodeID)
	if !ok {
		return "", false
	}
	if n.Revise != "" {
		return n.Revise, true
	}
	target := ""
	for _, e := range wf.Edges {
		if e.To != nodeID || e.From == target {
			continue
		}
		if p, ok := nodeByID(wf, e.From); ok && p.Worker != "" {
			if target != "" {
				return "", false
			}
			target = p.ID
		}
	}
	return target, target != ""
}

// revisionInputs returns, per revision target, the context its Worker re-runs
// with after a reviewer requested changes (ADR 0019): its output at the latest
// request and every round's feedback, oldest first. The feedback is stored as
// an artifact so its hash resolves like any other context hash.
func (s *Scheduler) revisionInputs(execID string) (map[string][]NodeInput, error) {
	events, err := s.log.ReadAll(execID)
	if err != nil {
		return nil, nil // a fresh execution has no log yet
	}
	type output struct {
		hash string
		typ  domain.ArtifactType
	}
	latest := map[string]output{}
	previous := map[string]output{}
	feedback := map[string][]string{}
	for _, ev := range events {
		switch ev.Type {
		case domain.ArtifactCreated:
			latest[ev.NodeID] = output{stringPayload(ev.Payload, "hash"), domain.ArtifactType(stringPayload(ev.Payload, "type"))}
		case domain.ApprovalChangesRequested:
			if target := stringPayload(ev.Payload, "revise"); target != "" {
				previous[target] = latest[target]
				feedback[target] = append(feedback[target], stringPayload(ev.Payload, "feedback"))
			}
		}
	}
	out := make(map[string][]NodeInput, len(feedback))
	for target, rounds := range feedback {
		var inputs []NodeInput
		if p := previous[target]; p.hash != "" {
			content, err := s.store.Get(p.hash)
			if err != nil {
				return nil, fmt.Errorf("engine: revise %q: reload previous output: %w", target, err)
			}
			inputs = append(inputs, NodeInput{FromNode: "your previous output", Content: content, Type: p.typ, Hash: p.hash, Revision: true})
		}
		var b strings.Builder
		b.WriteString("A reviewer requested changes to your previous output. Address every round, oldest first, and return the complete revised output.\n")
		for i, f := range rounds {
			fmt.Fprintf(&b, "\nRound %d:\n%s\n", i+1, f)
		}
		content := []byte(b.String())
		hash, err := s.store.Put(content)
		if err != nil {
			return nil, fmt.Errorf("engine: revise %q: store feedback: %w", target, err)
		}
		out[target] = append(inputs, NodeInput{FromNode: "reviewer feedback", Content: content, Type: domain.ArtifactMarkdown, Hash: hash, Revision: true})
	}
	return out, nil
}

func stringPayload(payload map[string]any, key string) string {
	if payload == nil {
		return ""
	}
	v, _ := payload[key].(string)
	return v
}

// Approval is a pending or decided mutation checkpoint of one execution, as the
// control plane and the SDK show it. Revise names the Worker node a change
// request re-runs (ADR 0019); it is empty when the checkpoint offers only
// approve and reject. Edit names the Worker node whose output holds the text
// this checkpoint writes, when a person may change it (ADR 0026). StandingKey is
// what the approval would cover if it also answered in later runs (ADR 0027).
type Approval struct {
	CheckpointID string         `json:"checkpointId"`
	NodeID       string         `json:"nodeId"`
	Tool         string         `json:"tool"`
	Status       string         `json:"status"`
	Mutation     map[string]any `json:"mutation,omitempty"`
	Input        any            `json:"input,omitempty"`
	Revise       string         `json:"revise,omitempty"`
	RoundsLeft   int            `json:"roundsLeft"`
	Edit         string         `json:"edit,omitempty"`
	StandingKey  string         `json:"standingKey,omitempty"`
}

// DecideApproval records a decision on one approval checkpoint of a paused
// execution: ApprovalGranted, ApprovalRejected (reason is optional), or
// ApprovalChangesRequested (feedback is required by the caller). appended is
// false when the same decision was already recorded, in which case the caller
// must not resume again. An unknown checkpoint is os.ErrNotExist. Callers
// serialize decisions on one execution and resume it (Resume, or ResumeFrom
// the returned Revise target for a change request) after an append.
func DecideApproval(log *eventlog.Log, execID, checkpoint string, decision domain.EventType, reason, feedback string) (Approval, bool, error) {
	return decide(log, execID, checkpoint, decision, reason, feedback, nil)
}

// ApproveEdited approves a checkpoint with the text a person changed (ADR
// 0026). The text goes into the output of the Worker node that proposed it, so
// every later node reads what the person approved, and that output must still
// pass the node's contract. The same decision covers the edited proposal, so
// the write does not ask again. Nodes that already finished are not repeated.
func ApproveEdited(log *eventlog.Log, st *store.Store, execID, checkpoint, text string) (Approval, bool, error) {
	return decide(log, execID, checkpoint, domain.ApprovalGranted, "", "", func(a Approval) (map[string]any, error) {
		return replaceText(log, st, execID, a, text)
	})
}

// replaceText records text as the output of the node a.Edit names and returns
// what the approval has to say about it. The output comes first in the log: a
// crash before the approval leaves an edited proposal that still asks.
func replaceText(log *eventlog.Log, st *store.Store, execID string, a Approval, text string) (map[string]any, error) {
	var snap Snapshot
	if err := log.ReadSnapshot(execID, &snap); err != nil {
		return nil, err
	}
	field := stringPayload(a.Mutation, "text")
	producer, path := textSource(&snap.Workflow, a.NodeID, field)
	input, ok := a.Input.(map[string]any)
	if producer.ID == "" || !ok {
		return nil, fmt.Errorf("checkpoint %s does not write the text of one AI step, so it cannot be edited; request changes or reject it", a.CheckpointID)
	}
	events, err := log.ReadAll(execID)
	if err != nil {
		return nil, err
	}
	var from, typ string
	for _, ev := range events {
		if ev.Type == domain.ArtifactCreated && ev.NodeID == producer.ID {
			from, typ = stringPayload(ev.Payload, "hash"), stringPayload(ev.Payload, "type")
		}
	}
	content, err := st.Get(from)
	if err != nil {
		return nil, fmt.Errorf("engine: edit the output of %q: %w", producer.ID, err)
	}
	var doc any
	dec := json.NewDecoder(bytes.NewReader(content))
	dec.UseNumber() // the other fields stay exactly as the model wrote them
	if err := dec.Decode(&doc); err != nil {
		return nil, fmt.Errorf("engine: edit the output of %q: %w", producer.ID, err)
	}
	if !setPath(doc, path, text) {
		return nil, fmt.Errorf("engine: the output of %q has no %q to edit", producer.ID, path)
	}
	edited, err := canonical.Marshal(doc)
	if err != nil {
		return nil, err
	}
	if w, ok := snap.Workers[producer.Worker]; ok {
		if err := contract.Enforce(w.Contract, edited); err != nil {
			return nil, fmt.Errorf("the edited text breaks what %q must return: %w", producer.ID, err)
		}
	}
	proposal := maps.Clone(input)
	proposal[field] = text
	raw, err := json.Marshal(proposal)
	if err != nil {
		return nil, err
	}
	granted, err := checkpointID(execID, a.NodeID, a.Tool, tool.Mutation{Operation: stringPayload(a.Mutation, "operation")}, raw)
	if err != nil {
		return nil, err
	}
	to, err := st.Put(edited)
	if err != nil {
		return nil, fmt.Errorf("engine: store the edited output of %q: %w", producer.ID, err)
	}
	if err := log.Append(execID, domain.Event{Type: domain.ArtifactCreated, ExecutionID: execID, NodeID: producer.ID, Timestamp: time.Now().UTC(), Payload: map[string]any{
		"hash": to, "type": typ, "editedFrom": from,
	}}); err != nil {
		return nil, err
	}
	return map[string]any{
		"grants": granted,
		"edited": map[string]any{"nodeId": producer.ID, "path": path, "from": from, "to": to},
	}, nil
}

// textSource names the Worker node, and the place in its output, that nodeID's
// input field takes its whole text from ("${fixer.content}"). The node is empty
// when the text comes from anywhere else.
func textSource(wf *domain.Workflow, nodeID, field string) (domain.Node, string) {
	n, ok := nodeByID(wf, nodeID)
	if !ok || n.Tool == nil || field == "" {
		return domain.Node{}, ""
	}
	ref, _ := n.Tool.Input[field].(string)
	m := placeholderRe.FindStringSubmatch(ref)
	if m == nil {
		return domain.Node{}, ""
	}
	id, path, _ := strings.Cut(m[1], ".")
	if p, ok := nodeByID(wf, id); ok && p.Worker != "" && path != "" {
		return p, path
	}
	return domain.Node{}, ""
}

// decide records one decision. edit runs once the checkpoint is known to be
// open and returns what an edited approval adds to the event.
func decide(log *eventlog.Log, execID, checkpoint string, decision domain.EventType, reason, feedback string, edit func(Approval) (map[string]any, error)) (Approval, bool, error) {
	approvals, err := Approvals(log, execID)
	if err != nil {
		return Approval{}, false, err
	}
	a, ok := approvals[checkpoint]
	if !ok {
		return Approval{}, false, os.ErrNotExist
	}
	switch a.Status {
	case approvalGranted:
		if decision == domain.ApprovalGranted && edit == nil {
			return a, false, nil
		}
		return Approval{}, false, fmt.Errorf("approval checkpoint %s was already granted", checkpoint)
	case approvalRejected:
		if decision == domain.ApprovalRejected {
			return a, false, nil
		}
		return Approval{}, false, fmt.Errorf("approval checkpoint %s was already rejected", checkpoint)
	case approvalChangesRequested:
		return Approval{}, false, fmt.Errorf("changes were already requested at checkpoint %s; wait for the revised proposal", checkpoint)
	}
	payload := map[string]any{"checkpointId": checkpoint, "tool": a.Tool}
	if edit != nil {
		more, err := edit(a)
		if err != nil {
			return Approval{}, false, err
		}
		maps.Copy(payload, more)
	}
	switch decision {
	case domain.ApprovalGranted:
		a.Status = approvalGranted
	case domain.ApprovalRejected:
		a.Status = approvalRejected
		if reason != "" {
			payload["reason"] = reason
		}
	case domain.ApprovalChangesRequested:
		if a.Revise == "" {
			return Approval{}, false, fmt.Errorf("checkpoint %s has no single Worker to revise; approve or reject it", checkpoint)
		}
		if a.RoundsLeft <= 0 {
			return Approval{}, false, fmt.Errorf("%s was already revised %d times in this run; approve or reject it", a.Revise, MaxRevisionRounds)
		}
		a.Status = approvalChangesRequested
		payload["revise"] = a.Revise
		payload["round"] = MaxRevisionRounds - a.RoundsLeft + 1
		payload["feedback"] = feedback
		payload["feedbackHash"] = canonical.HashBytes([]byte(feedback))
		a.RoundsLeft--
	}
	payload["status"] = a.Status
	if err := log.Append(execID, domain.Event{Type: decision, ExecutionID: execID, NodeID: a.NodeID, Timestamp: time.Now().UTC(), Payload: payload}); err != nil {
		return Approval{}, false, err
	}
	return a, true, nil
}

// Approvals folds an execution's log into its approval checkpoints, keyed by
// checkpoint id, with each one's status and, when a reviewer can request
// changes, the Worker node that would re-run and the rounds left.
func Approvals(log *eventlog.Log, execID string) (map[string]Approval, error) {
	events, err := log.ReadAll(execID)
	if err != nil {
		return nil, err
	}
	out := map[string]Approval{}
	rounds := map[string]int{}
	for _, ev := range events {
		switch ev.Type {
		case domain.ApprovalRequested:
			id := stringPayload(ev.Payload, "checkpointId")
			if id == "" {
				continue
			}
			out[id] = Approval{
				CheckpointID: id,
				NodeID:       ev.NodeID,
				Tool:         stringPayload(ev.Payload, "tool"),
				Status:       approvalPending,
				Mutation:     mapPayload(ev.Payload, "mutation"),
				Input:        ev.Payload["input"],
				StandingKey:  stringPayload(ev.Payload, "standingKey"),
			}
		case domain.ApprovalGranted, domain.ApprovalRejected, domain.ApprovalChangesRequested:
			id := stringPayload(ev.Payload, "checkpointId")
			if id == "" {
				continue
			}
			a := out[id]
			a.CheckpointID = id
			a.NodeID = ev.NodeID
			a.Tool = stringPayload(ev.Payload, "tool")
			switch ev.Type {
			case domain.ApprovalGranted:
				a.Status = approvalGranted
				// Nobody was asked: the grant itself says what a standing approval covered.
				if ev.Payload["standing"] != nil {
					a.Mutation, a.Input = mapPayload(ev.Payload, "mutation"), ev.Payload["input"]
				}
				// An edited proposal is another checkpoint, granted by the same decision.
				if edited := stringPayload(ev.Payload, "grants"); edited != "" {
					out[edited] = Approval{CheckpointID: edited, NodeID: a.NodeID, Tool: a.Tool, Status: approvalGranted}
				}
			case domain.ApprovalRejected:
				a.Status = approvalRejected
			default:
				a.Status = approvalChangesRequested
				rounds[stringPayload(ev.Payload, "revise")]++
			}
			out[id] = a
		}
	}
	var snap Snapshot
	if log.ReadSnapshot(execID, &snap) == nil {
		for id, a := range out {
			if target, ok := RevisionTarget(&snap.Workflow, a.NodeID); ok {
				a.Revise, a.RoundsLeft = target, max(0, MaxRevisionRounds-rounds[target])
			}
			source, _ := textSource(&snap.Workflow, a.NodeID, stringPayload(a.Mutation, "text"))
			a.Edit = source.ID
			out[id] = a
		}
	}
	return out, nil
}

func mapPayload(payload map[string]any, key string) map[string]any {
	v, _ := payload[key].(map[string]any)
	return v
}
