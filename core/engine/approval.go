package engine

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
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
// approve and reject.
type Approval struct {
	CheckpointID string         `json:"checkpointId"`
	NodeID       string         `json:"nodeId"`
	Tool         string         `json:"tool"`
	Status       string         `json:"status"`
	Mutation     map[string]any `json:"mutation,omitempty"`
	Input        any            `json:"input,omitempty"`
	Revise       string         `json:"revise,omitempty"`
	RoundsLeft   int            `json:"roundsLeft"`
}

// DecideApproval records a decision on one approval checkpoint of a paused
// execution: ApprovalGranted, ApprovalRejected (reason is optional), or
// ApprovalChangesRequested (feedback is required by the caller). appended is
// false when the same decision was already recorded, in which case the caller
// must not resume again. An unknown checkpoint is os.ErrNotExist. Callers
// serialize decisions on one execution and resume it (Resume, or ResumeFrom
// the returned Revise target for a change request) after an append.
func DecideApproval(log *eventlog.Log, execID, checkpoint string, decision domain.EventType, reason, feedback string) (Approval, bool, error) {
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
		if decision == domain.ApprovalGranted {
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
				out[id] = a
			}
		}
	}
	return out, nil
}

func mapPayload(payload map[string]any, key string) map[string]any {
	v, _ := payload[key].(map[string]any)
	return v
}
