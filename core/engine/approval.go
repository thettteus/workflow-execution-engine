package engine

import (
	"errors"
	"fmt"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/tool"
)

var (
	ErrApprovalRequired = errors.New("engine: approval required")
	ErrApprovalRejected = errors.New("engine: approval rejected")
)

type approvalStatus string

const (
	approvalPending  approvalStatus = "pending"
	approvalGranted  approvalStatus = "granted"
	approvalRejected approvalStatus = "rejected"
	// approvalChangesRequested makes an unchanged proposal ask again (ADR 0019).
	approvalChangesRequested approvalStatus = "changes-requested"
)

// MaxRevisionRounds is how many change requests one execution accepts per
// revision target before only approve and reject remain (ADR 0019).
const MaxRevisionRounds = 3

type approvalRecord struct {
	CheckpointID string
	NodeID       string
	Tool         string
	Status       approvalStatus
	Mutation     tool.Mutation
}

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

func (s *Scheduler) approvalRecords(execID string) map[string]approvalRecord {
	events, err := s.log.ReadAll(execID)
	if err != nil {
		return nil
	}
	out := map[string]approvalRecord{}
	for _, ev := range events {
		switch ev.Type {
		case domain.ApprovalRequested:
			rec := approvalRecord{
				CheckpointID: stringPayload(ev.Payload, "checkpointId"),
				NodeID:       ev.NodeID,
				Tool:         stringPayload(ev.Payload, "tool"),
				Status:       approvalPending,
			}
			if rec.CheckpointID != "" {
				out[rec.CheckpointID] = rec
			}
		case domain.ApprovalGranted, domain.ApprovalRejected, domain.ApprovalChangesRequested:
			id := stringPayload(ev.Payload, "checkpointId")
			if id == "" {
				continue
			}
			rec := out[id]
			rec.CheckpointID = id
			rec.NodeID = ev.NodeID
			rec.Tool = stringPayload(ev.Payload, "tool")
			switch ev.Type {
			case domain.ApprovalGranted:
				rec.Status = approvalGranted
			case domain.ApprovalRejected:
				rec.Status = approvalRejected
			default:
				rec.Status = approvalChangesRequested
			}
			out[id] = rec
		}
	}
	return out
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
