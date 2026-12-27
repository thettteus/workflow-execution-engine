package server

import (
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/diagnostic"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
)

// runTime splits a run's wall clock into AI steps, tools and waiting for a
// person. Parallel steps count once: AI first, then tools, then waiting.
type runTime struct {
	ai, tool, wait time.Duration
	open           map[string]domain.EventType // step → what opened its current activity
	last           time.Time
}

func (t *runTime) add(ev domain.Event) {
	active := map[domain.EventType]bool{}
	for _, by := range t.open {
		active[by] = true
	}
	gap := max(ev.Timestamp.Sub(t.last), 0)
	switch {
	case active[domain.WorkerStarted]:
		t.ai += gap
	case active[domain.ToolCalled]:
		t.tool += gap
	case active[domain.ApprovalRequested]:
		t.wait += gap
	}
	t.last = ev.Timestamp

	switch ev.Type {
	case domain.WorkerStarted, domain.ToolCalled, domain.ApprovalRequested:
		if t.open == nil {
			t.open = map[string]domain.EventType{}
		}
		t.open[ev.NodeID] = ev.Type
	case domain.WorkerFinished, domain.Failure, domain.ApprovalGranted, domain.ApprovalRejected, domain.ApprovalChangesRequested:
		delete(t.open, ev.NodeID)
	case domain.ExecutionFinished:
		// A paused run still waits; nothing else keeps working after it stops.
		for id, by := range t.open {
			if by != domain.ApprovalRequested {
				delete(t.open, id)
			}
		}
	}
}

// failureReason names why a run stopped, in words that group with other runs.
// Logs written before structured diagnostics carry only the error text.
func failureReason(ev domain.Event) string {
	switch ev.Type {
	case domain.BudgetExceeded:
		return "Budget limit reached"
	case domain.ApprovalRejected:
		return "Change rejected in review"
	}
	text, _ := ev.Payload["error"].(string)
	details, _ := ev.Payload["diagnostic"].(map[string]any)
	kind, _ := details["kind"].(string)
	code, _ := details["code"].(string)
	has := func(parts ...string) bool {
		for _, part := range parts {
			if strings.Contains(text, part) {
				return true
			}
		}
		return false
	}
	switch {
	case has(engine.ErrApprovalRejected.Error()):
		return "Change rejected in review"
	case kind == string(diagnostic.KindBudget):
		return "Budget limit reached"
	case has("is not on the workflow"):
		return "Host or command not allowed"
	case code == "provider_not_configured":
		return "AI provider not connected"
	case code == "provider_fatal":
		return "AI provider rejected the request"
	case kind == string(diagnostic.KindProvider), has("status 429"):
		return "AI provider unavailable or rate limited"
	case code == "output_limit":
		return "AI answer cut at its output limit"
	case code == "contract_violation":
		return "AI output in the wrong format"
	case code == "tool_input_unresolved", code == "workflow_input_missing", has(`placeholder "`):
		return "Missing input"
	case has("no such file or directory", "is a directory"):
		return "File not found"
	case has("(exit "):
		return "Command failed"
	case has("http: "):
		return "Web request failed"
	}
	return "Other error"
}
