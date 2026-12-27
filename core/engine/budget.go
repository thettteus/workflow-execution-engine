package engine

import (
	"fmt"
	"sync"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
)

// warnThreshold is the fraction of a limit at which a BudgetWarning fires.
const warnThreshold = 0.8

// budgetTracker accumulates spend against a Budget and reports when a warning
// or hard-stop threshold is crossed. A limit of 0 in any dimension means "no
// limit" for that dimension. The nodes at work add to the spend while the
// scheduler's coordinator reads it; the rest changes only before they start, and
// warned only in the coordinator.
type budgetTracker struct {
	limit  domain.Budget
	start  time.Time
	now    func() time.Time
	warned bool

	mu     sync.Mutex
	cost   float64
	tokens int64
}

func newBudgetTracker(limit domain.Budget, now func() time.Time) *budgetTracker {
	if now == nil {
		now = time.Now
	}
	return &budgetTracker{limit: limit, start: now(), now: now}
}

// add records the spend of one attempt.
func (b *budgetTracker) add(cost float64, tokens int64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.cost += cost
	b.tokens += tokens
}

func (b *budgetTracker) spent() (cost float64, tokens int64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.cost, b.tokens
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
	cost, tokens := b.spent()
	if b.limit.MaxCostUSD > 0 && cost >= b.limit.MaxCostUSD {
		return dimCost
	}
	if b.limit.MaxTokens > 0 && tokens >= b.limit.MaxTokens {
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
	cost, tokens := b.spent()
	if b.limit.MaxCostUSD > 0 && cost >= warnThreshold*b.limit.MaxCostUSD {
		hit = true
	}
	if b.limit.MaxTokens > 0 && float64(tokens) >= warnThreshold*float64(b.limit.MaxTokens) {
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
	cost, tokens := b.spent()
	return map[string]any{
		"spentCostUsd":  cost,
		"spentTokens":   tokens,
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
		case domain.BudgetRaised:
			warned = false // the new limit has its own warning
		}
	}
	return cost, tokens, warned, active
}

// RaiseBudget records higher limits for a run that stopped at one, so Resume
// goes on with them (REQ-BUDGET-06, ADR 0031). A zero, or the limit the run has
// and did not reach, changes nothing. adjust is what Resume will get: it can
// change the limit in force.
func (s *Scheduler) RaiseBudget(execID string, to domain.Budget, adjust ...func(*RunOptions)) error {
	snap, _, err := s.reconstruct(execID)
	if err != nil {
		return err
	}
	now := snap.Options(execID, adjust...).Budget
	cost, tokens, _, active := s.recordedSpend(execID)
	payload := map[string]any{}
	for _, l := range []struct {
		key, name      string
		to, now, spent float64
	}{
		{"maxCostUsd", dimCost, to.MaxCostUSD, now.MaxCostUSD, cost},
		{"maxTokens", dimTokens, float64(to.MaxTokens), float64(now.MaxTokens), float64(tokens)},
		{"maxDurationMs", dimDuration, float64(to.MaxDurationMs), float64(now.MaxDurationMs), float64(active.Milliseconds())},
	} {
		if l.to == 0 || (l.to == l.now && l.to > l.spent) {
			continue
		}
		if l.now == 0 {
			return fmt.Errorf("engine: this run has no %s limit to raise", l.name)
		}
		if l.to <= max(l.now, l.spent) {
			return fmt.Errorf("engine: %s must be above %v, the limit or the spending so far", l.key, max(l.now, l.spent))
		}
		payload[l.key] = l.to
	}
	if len(payload) > 0 {
		s.emit(execID, domain.BudgetRaised, "", payload)
	}
	return nil
}

// applyRaised puts the limits a BudgetRaised event recorded into b.
func applyRaised(b *domain.Budget, payload map[string]any) {
	if v, ok := payload["maxCostUsd"].(float64); ok {
		b.MaxCostUSD = v
	}
	if v, ok := payload["maxTokens"].(float64); ok {
		b.MaxTokens = int64(v)
	}
	if v, ok := payload["maxDurationMs"].(float64); ok {
		b.MaxDurationMs = int64(v)
	}
}

// activeDuration sums the time between consecutive recorded events, except
// time no segment was running (REQ-BUDGET-04's declared policy):
//   - the gap after each ExecutionFinished: every segment (a pause for approval,
//     a cancel) ends with one, and the wait for the next segment is not
//     execution time. A BudgetRaised is recorded in that wait;
//   - the gap before a reconciled Cancelled: a process that died mid-run is
//     closed by `wee serve` on restart, stamped then, so the gap is downtime.
//     Only that out-of-process path gives Cancelled a "reason"; the engine's
//     own Cancelled carries none.
func activeDuration(events []domain.Event) time.Duration {
	var total time.Duration
	for i := 1; i < len(events); i++ {
		if t := events[i-1].Type; t == domain.ExecutionFinished || t == domain.BudgetRaised {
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
