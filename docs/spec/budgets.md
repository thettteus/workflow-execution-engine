# Spec — Budgets

**Prefix:** `REQ-BUDGET` · **Status:** partially DELIVERED (M1.3; real-cost wiring M1.4; REQ-BUDGET-04
M2.14) · **Principles:** PRIN-05 · **Implementation:** `core/engine/budget.go`, `core/cost/` (M1.4)

Every execution declares a budget: max cost (USD), max tokens, max duration, max retries per node. The
runtime enforces it and fails fast with a clear event. **No silent $40 executions.** A zero limit means
unlimited (explicitly chosen, not defaulted into).

### REQ-BUDGET-01 — Enforcement before spend
The engine shall check the budget before each node dispatch and before each model call, and shall halt the
execution the moment a limit is crossed — emitting `BudgetExceeded` and returning the distinct
`ErrBudgetExceeded` (CLI exit code 2).
- **Rationale:** PRIN-05 — the halt happens *before* the next spend, not after the invoice.
- **Implementation note:** spend changes only when a node completes, so the check runs on every
  completion, successful or failed. That is the point where new nodes become dispatchable, so no node is
  dispatched past a crossed limit. Two consequences follow. In-flight parallel nodes, and the retries inside
  one node, are not interrupted by cost or token limits, so a run can overshoot by up to that work (duration
  is checked per attempt, REQ-BUDGET-04). A resumed run (every approval is one) is the same execution: the
  cost and tokens recorded by earlier segments seed its tracker, and it halts before dispatching anything if
  they already cross a limit. Duration is seeded the same way (REQ-BUDGET-04); until M2.14 it restarted per
  segment. `BudgetExceeded` names the limit that was crossed in `dimension` (`cost`, `tokens`, `duration`).
- **Delivered by:** M1.3 (halt mechanics), M1.4 (real cost feed). **Verified by:**
  `TestBudgetExceededHalts`, `TestFailedSpendCanExhaustBudget`, `TestResumeContinuesRecordedBudget`;
  _pending_ M1.4 real-cost test.

### REQ-BUDGET-02 — Early warning
When cumulative spend crosses 80% of any budget dimension, the engine shall emit `BudgetWarning` exactly
once for that dimension.
- **Delivered by:** M1.3. **Verified by:** covered within scheduler tests (warn threshold in
  `budgetTracker`); explicit test _pending_ M1.4.

### REQ-BUDGET-03 — Accurate per-call accounting
When a model call completes, the engine shall record input/output tokens and compute cost from the
provider's published rates, aggregated per node and rolled up per execution (feeding REQ-METRIC-01). This
holds whether or not the call's output clears its contract: a rejected attempt was still billed.
- **Implementation note:** a rejected attempt's spend travels with its error (`engine.WithSpend`).
  - A node that later succeeds reports the total of all its attempts on `WorkerFinished`.
  - A node that fails reports the spend of its rejected attempts on `Failure` (`costUsd`/`tokens`).
  - `Retry` carries each attempt's `attemptCostUsd`/`attemptTokens`, for information only.

  Before 2026-10-25, only the final, successful attempt was counted. A call cut off by cancellation or a
  transport error returns no usage, so it still cannot be priced.
- **Delivered by:** M1.4 (`core/cost/accounting.go`). **Verified by:** `cost` package tests; real per-call
  cost surfaced through `NodeResult.CostUSD` (`engine.TestNoMalformedOutputCrossesBoundary` asserts it is
  priced); `engine.TestRejectedAttemptSpendIsCounted`, `engine.TestFailedNodeSpendIsCounted`.

### REQ-BUDGET-04 — One duration allowance per execution
The duration limit shall be one elapsed-time allowance for the whole execution. Inference, Contract
validation, retries, and cascade tiers all draw from it; no attempt receives a fresh one.
- Before each model attempt, the engine shall check the remaining duration and shall not start the attempt
  if none remains. Each model call shall run under a deadline no later than the remaining duration.
- `Retry` and `ModelEscalated` shall carry `remainingDurationMs`, measured before the attempt they announce.
- When the allowance runs out, between attempts or mid-call, the engine shall emit `BudgetExceeded` with
  `dimension: "duration"` and return `ErrBudgetExceeded`. Deadline exhaustion shall never be classified as a
  transient provider timeout (REQ-MODEL-05), which would retry. A provider timeout that fires while
  allowance remains stays transient.
- Time paused for a human approval does not count toward the allowance. This is the declared policy, not a
  side effect of resuming: a resumed segment seeds its elapsed time from the active time recorded by
  earlier segments (their event timestamps), as it seeds cost and tokens (REQ-BUDGET-01). A resume never
  restarts the clock.
- **Rationale:** PRIN-05. A cascade makes the gap concrete: each tier can finish inside its own provider
  timeout while the node as a whole overruns the execution's deadline. Separating "the execution ran out
  of time" from "the provider timed out" keeps the retry decision correct and the log debuggable, and keeps
  the latency an evaluation reports (REQ-ROUTE-05) end-to-end, like its cost.
- **Implementation note:** the deadline is `start + maxDurationMs`, fixed when a segment starts (seeded
  by earlier segments' active time). Each node runs under it as a `context` deadline, so it bounds the
  attempts, the model call inside each, and the backoff between them. Active time excludes the wait after
  each segment's `ExecutionFinished` and, for a process that died mid-run, the downtime before `wee serve`
  reconciled it.
- **Delivered by:** M2.14 ([ADR 0018](../adr/0018-model-cascade.md)). **Verified by:**
  `engine.TestDurationAllowanceSpansContractRetries`, `engine.TestDeadlineMidCallIsNotAProviderTimeout`,
  `engine.TestProviderTimeoutWithAllowanceLeftStaysTransient`, `engine.TestActiveDurationSkipsPausedTime`.
