package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/diagnostic"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/tool"
)

// ToolExecutor is the deterministic, tool-backed NodeExecutor (ADR 0008,
// REQ-WORKER-05): it resolves a node's ToolCall against the tool registry and
// invokes it via tool.Invoke — no model ever selects or shapes a tool call's
// input (ADR 0006). It implements ToolEmitter, not CacheKeyer: its
// ToolCalled/ToolResult events reach the real execution log through the
// scheduler's per-call emit closure, and tool-backed nodes are never cached
// (REQ-WORKER-07) — a Tool is opaque to the engine, which cannot verify its
// Execute doesn't read ambient state.
//
// Every error ToolExecutor returns is Fatal: no REQ asks for tool-call retry
// classification (unlike REQ-MODEL-05's model-specific transient/fatal split),
// and inventing transient-error heuristics for git/http/terminal here would
// be undelivered scope. This is a disclosed v1 simplification, not an
// oversight.
type ToolExecutor struct {
	tools *tool.Registry
	now   func() time.Time
}

// NewToolExecutor builds a ToolExecutor over the given tool registry.
func NewToolExecutor(tools *tool.Registry) *ToolExecutor {
	return &ToolExecutor{tools: tools, now: time.Now}
}

var (
	_ NodeExecutor = (*ToolExecutor)(nil)
	_ ToolEmitter  = (*ToolExecutor)(nil)
)

// Execute implements NodeExecutor for callers that don't need the emit
// bridge (e.g. direct unit tests). The scheduler always calls
// ExecuteWithEmit (node.go's ToolEmitter type assertion).
func (e *ToolExecutor) Execute(ctx context.Context, req NodeRequest) (NodeResult, error) {
	return e.execute(ctx, req, func(domain.EventType, map[string]any) {})
}

// ExecuteWithEmit implements ToolEmitter.
func (e *ToolExecutor) ExecuteWithEmit(ctx context.Context, req NodeRequest, emit func(domain.EventType, map[string]any)) (NodeResult, error) {
	return e.execute(ctx, req, emit)
}

func (e *ToolExecutor) execute(ctx context.Context, req NodeRequest, emit func(domain.EventType, map[string]any)) (NodeResult, error) {
	call := req.Node.Tool
	if call == nil {
		err := fmt.Errorf("engine: node %q is not tool-backed", req.Node.ID)
		return NodeResult{}, Fatal(diagnostic.Wrap(err, diagnostic.KindValidation, "tool_call_missing", req.Node.ID, "tool.resolve", "node has no Tool call configured", "choose a Tool and provide valid input JSON"))
	}
	t, ok := e.tools.Get(call.ToolName)
	if !ok {
		err := fmt.Errorf("engine: node %q: no tool registered as %q", req.Node.ID, call.ToolName)
		return NodeResult{}, Fatal(diagnostic.Wrap(err, diagnostic.KindTool, "tool_not_registered", req.Node.ID, "tool.lookup", "tool is not registered in this workspace", "enable the tool in the workflow directory's wee.yaml"))
	}

	secrets := make(map[string]string)
	refHashes := make(map[string]bool)
	resolved, err := resolveToolInput(call.Input, req.Inputs, req.WorkflowInputs, req.ConnectionRefs, secrets, refHashes)
	if err != nil {
		what, fix := "tool input reference could not be resolved", "check artifact, input, env, and connection placeholders"
		var h hinted
		if errors.As(err, &h) {
			what, fix = h.what, h.fix
		}
		err = fmt.Errorf("engine: node %q: resolving tool input: %w", req.Node.ID, err)
		return NodeResult{}, Fatal(diagnostic.Wrap(err, diagnostic.KindValidation, "tool_input_unresolved", req.Node.ID, "tool.input.resolve", what, fix))
	}
	inputBytes, err := json.Marshal(resolved)
	if err != nil {
		err = fmt.Errorf("engine: node %q: encoding tool input: %w", req.Node.ID, err)
		return NodeResult{}, Fatal(diagnostic.Wrap(err, diagnostic.KindValidation, "tool_input_encode_failed", req.Node.ID, "tool.input.encode", "tool input could not be encoded", "check that tool input is JSON-serializable"))
	}

	// Every event tool.Invoke emits is redacted before it reaches the real
	// log — this is the fix that keeps a resolved ${env:...} secret out of
	// persisted events (NFR-SEC-01); see redactPayload's doc comment.
	redactedInput := redactBytes(inputBytes, secrets)
	if err := e.checkApproval(req, t, inputBytes, redactedInput, secrets, emit); err != nil {
		return NodeResult{}, err
	}
	out, invokeErr := tool.Invoke(ctx, t, inputBytes, func(evType domain.EventType, payload map[string]any) {
		emit(evType, redactPayload(payload, secrets))
	}, e.now)
	if invokeErr != nil {
		// The error path is outside the emit bridge — Scheduler.executeNode
		// logs err.Error() directly on Failure — so it must be redacted here
		// too, not just at the event-payload level above.
		cause, fix := invokeErr.Error(), ""
		if d, ok := diagnostic.From(invokeErr); ok {
			// One hint, from the place that knows what went wrong.
			bare := *d
			bare.LikelyFix = ""
			cause, fix = bare.Error(), d.LikelyFix
		}
		err = fmt.Errorf("%s", redactString(cause, secrets))
		return NodeResult{}, Fatal(diagnostic.Wrap(err, diagnostic.KindTool, "tool_execution_failed", req.Node.ID, "tool.invoke", "tool call failed", fix))
	}

	// The resulting artifact itself is a third leak vector, not just events
	// and errors: a tool's real output can legitimately echo back what it was
	// given — e.g. terminal's `curl -v` prints the request headers it sent to
	// stderr; an http response can mirror request data in some APIs' error
	// bodies. The artifact is content-addressed and stored verbatim
	// (core/store), so it gets the same redaction before the engine ever
	// writes it.
	out = redactBytes(out, secrets)

	artifactType := domain.ArtifactJSON
	if at, ok := t.(interface{ ArtifactType() domain.ArtifactType }); ok {
		artifactType = at.ArtifactType()
	}

	hashes := make([]string, 0, len(refHashes))
	for h := range refHashes {
		hashes = append(hashes, h)
	}

	return NodeResult{
		Content:       out,
		Type:          artifactType,
		MimeType:      "application/json",
		ContextHashes: hashes,
	}, nil
}

func (e *ToolExecutor) checkApproval(req NodeRequest, t tool.Tool, inputBytes, redactedInput []byte, secrets map[string]string, emit func(domain.EventType, map[string]any)) error {
	if req.AllowUnattendedMutations {
		return nil
	}
	if err := tool.ValidateInput(t, inputBytes); err != nil {
		return Fatal(err)
	}
	describer, ok := t.(tool.MutationDescriber)
	if !ok {
		return nil
	}
	mutation, err := describer.DescribeMutation(redactedInput)
	if err != nil {
		return Fatal(fmt.Errorf("engine: node %q: describe mutation: %w", req.Node.ID, err))
	}
	if !mutation.Mutating {
		return nil
	}
	mutation.Diff = redactString(mutation.Diff, secrets) // the file on disk may hold a resolved secret
	id, err := checkpointID(req.ExecutionID, req.Node.ID, t.Name(), mutation, redactedInput)
	if err != nil {
		return Fatal(fmt.Errorf("engine: node %q: approval checkpoint: %w", req.Node.ID, err))
	}
	switch rec := req.Approvals[id]; rec.Status {
	case approvalGranted:
		return nil
	case approvalRejected:
		return Fatal(approvalRejectedError{CheckpointID: id, NodeID: req.Node.ID, Tool: t.Name()})
	case approvalPending:
		return Fatal(approvalRequiredError{CheckpointID: id, NodeID: req.Node.ID, Tool: t.Name(), Mutation: mutation})
	default: // first time here, or changes were requested and the proposal is unchanged
		key, err := standingKey(req.Node.ID, t.Name(), mutation, redactedInput)
		if err != nil {
			return Fatal(fmt.Errorf("engine: node %q: standing approval: %w", req.Node.ID, err))
		}
		payload := map[string]any{
			"checkpointId": id,
			"tool":         t.Name(),
			"toolVersion":  t.Version(),
			"mutation":     mutation,
			"input":        json.RawMessage(redactedInput),
		}
		if req.Standing != nil && !sentBack(req.Approvals, req.Node.ID) {
			if from, ok := req.Standing(key); ok {
				payload["status"], payload["standing"] = approvalGranted, from
				emit(domain.ApprovalGranted, payload)
				return nil
			}
		}
		payload["standingKey"] = key
		emit(domain.ApprovalRequested, payload)
		return Fatal(approvalRequiredError{CheckpointID: id, NodeID: req.Node.ID, Tool: t.Name(), Mutation: mutation})
	}
}

// redactPayload substitutes any resolved secret value in an event payload
// with the placeholder string that produced it, targeting the specific keys
// tool.Invoke's ToolCalled/ToolResult payloads use (core/tool/tool.go):
// "input"/"output" (json.RawMessage) and "error" (string). Coupled to that
// exact shape on purpose — this is a narrow fix for this new code path, not
// the general M2.0 redaction pass across the whole engine.
func redactPayload(payload map[string]any, secrets map[string]string) map[string]any {
	if len(secrets) == 0 {
		return payload
	}
	out := make(map[string]any, len(payload))
	for k, v := range payload {
		switch k {
		case "input", "output", "record":
			if raw, ok := v.(json.RawMessage); ok {
				out[k] = json.RawMessage(redactBytes(raw, secrets))
				continue
			}
		case "error":
			if s, ok := v.(string); ok {
				out[k] = redactString(s, secrets)
				continue
			}
		}
		out[k] = v
	}
	return out
}
