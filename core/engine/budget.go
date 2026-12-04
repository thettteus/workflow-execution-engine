package engine

import (
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
)

// warnThreshold is the fraction of a limit at which a BudgetWarning fires.
const warnThreshold = 0.8

// budgetTracker accumulates spend against a Budget and reports when a warning
// or hard-stop threshold is crossed. A limit of 0 in any dimension means "no
// limit" for that dimension. Not safe for concurrent use; the scheduler updates
// it only from its coordinator goroutine.
type budgetTracker struct {
	limit  domain.Budget
	start  time.Time
	now    func() time.Time
	cost   float64
	tokens int64
	warned bool
}

func newBudgetTracker(limit domain.Budget, now func() time.Time) *budgetTracker {
	if now == nil {
		now = time.Now
	}
	return &budgetTracker{limit: limit, start: now(), now: now}
}

// add records the spend of one completed node.
func (b *budgetTracker) add(cost float64, tokens int64) {
	b.cost += cost
	b.tokens += tokens
}

func (b *budgetTracker) elapsedMs() int64 {
	return b.now().Sub(b.start).Milliseconds()
}

// Budget dimensions, as named in BudgetExceeded's "dimension" field.
const (
	dimCost     = "cost"
	dimTokens   = "tokens"
	dimDuration = "duration"
)

// exceeded returns the first limit reached (spend >= limit), or "" if none.
func (b *budgetTracker) exceeded() string {
	if b.limit.MaxCostUSD > 0 && b.cost >= b.limit.MaxCostUSD {
		return dimCost
	}
	if b.limit.MaxTokens > 0 && b.tokens >= b.limit.MaxTokens {
		return dimTokens
	}
	if b.limit.MaxDurationMs > 0 && b.elapsedMs() >= b.limit.MaxDurationMs {
		return dimDuration
	}
	return ""
}

// deadline is when the execution's single duration allowance runs out
// (REQ-BUDGET-04), or the zero time when duration is unlimited. Every node
// attempt, cascade tier, and backoff sleep draws from it.
func (b *budgetTracker) deadline() time.Time {
	if b.limit.MaxDurationMs <= 0 {
		return time.Time{}
	}
	return b.start.Add(time.Duration(b.limit.MaxDurationMs) * time.Millisecond)
}

// seedElapsed counts active time an execution's earlier segments already used,
// so a resume continues the clock instead of restarting it (REQ-BUDGET-04).
func (b *budgetTracker) seedElapsed(d time.Duration) {
	b.start = b.start.Add(-d)
}

// shouldWarn reports whether any limit has crossed warnThreshold, firing at
// most once for the lifetime of the tracker.
func (b *budgetTracker) shouldWarn() bool {
	if b.warned {
		return false
	}
	hit := false
	if b.limit.MaxCostUSD > 0 && b.cost >= warnThreshold*b.limit.MaxCostUSD {
		hit = true
	}
	if b.limit.MaxTokens > 0 && float64(b.tokens) >= warnThreshold*float64(b.limit.MaxTokens) {
		hit = true
	}
	if b.limit.MaxDurationMs > 0 && float64(b.elapsedMs()) >= warnThreshold*float64(b.limit.MaxDurationMs) {
		hit = true
	}
	if hit {
		b.warned = true
	}
	return hit
}

// status is the payload shared by BudgetWarning / BudgetExceeded events.
func (b *budgetTracker) status() map[string]any {
	return map[string]any{
		"spentCostUsd":  b.cost,
		"spentTokens":   b.tokens,
		"elapsedMs":     b.elapsedMs(),
		"maxCostUsd":    b.limit.MaxCostUSD,
		"maxTokens":     b.limit.MaxTokens,
		"maxDurationMs": b.limit.MaxDurationMs,
	}
}

// recordedSpend sums the cost and tokens an execution's log already records —
// WorkerFinished totals plus the spend Failure events carry for nodes whose
// attempts were billed but rejected — and whether a BudgetWarning already
// fired, so a resumed segment continues the execution's budget instead of
// starting a fresh one. An unreadable log contributes nothing.
func (s *Scheduler) recordedSpend(execID string) (cost float64, tokens int64, warned bool, active time.Duration) {
	events, err := s.log.ReadAll(execID)
	if err != nil {
		return 0, 0, false, 0
	}
	active = activeDuration(events)
	for _, ev := range events {
		switch ev.Type {
		case domain.WorkerFinished, domain.Failure:
			if c, ok := ev.Payload["costUsd"].(float64); ok {
				cost += c
			}
			if t, ok := ev.Payload["tokens"].(float64); ok {
				tokens += int64(t)
			}
		case domain.BudgetWarning:
			warned = true
		}
	}
	return cost, tokens, warned, active
}

// activeDuration sums the time between consecutive recorded events, except
// time no segment was running (REQ-BUDGET-04's declared policy):
//   - the gap after each ExecutionFinished: every segment (a pause for approval,
//     a cancel) ends with one, and the wait for the next segment is not
//     execution time;
//   - the gap before a reconciled Cancelled: a process that died mid-run is
//     closed by `wee serve` on restart, stamped then, so the gap is downtime.
//     Only that out-of-process path gives Cancelled a "reason"; the engine's
//     own Cancelled carries none.
func activeDuration(events []domain.Event) time.Duration {
	var total time.Duration
	for i := 1; i < len(events); i++ {
		if events[i-1].Type == domain.ExecutionFinished {
			continue
		}
		if events[i].Type == domain.Cancelled && events[i].Payload["reason"] != nil {
			continue
		}
		if d := events[i].Timestamp.Sub(events[i-1].Timestamp); d > 0 {
			total += d
		}
	}
	return total
}
