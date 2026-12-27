# Spec — Budgets

**Prefix:** `REQ-BUDGET` · **Status:** partially DELIVERED (M1.3; real-cost wiring M1.4; REQ-BUDGET-04
M2.14; REQ-BUDGET-05..06 M2.22; REQ-BUDGET-07 M2.23) · **Principles:** PRIN-05 · **Implementation:** `core/engine/budget.go`, `core/cost/` (M1.4)

Every execution declares a budget: max cost (USD), max tokens, max duration, max retries per node. The
runtime enforces it and fails fast with a clear event. **No silent $40 executions.** A zero limit means
unlimited (explicitly chosen, not defaulted into).

### REQ-BUDGET-01 — Enforcement before spend
The engine shall check the budget before each node dispatch and before each attempt of a node. Once a limit is
crossed, it shall start no other node or attempt. When a node was still ready to start, or a running one was due
another attempt, it shall emit `BudgetExceeded` and return the distinct `ErrBudgetExceeded` (CLI exit code 2). An
attempt already running when a cost or token limit is crossed shall finish, and its result shall count. When nothing
was left to start, the execution shall succeed with the warning of REQ-BUDGET-02. A node that gets no other attempt
shall fail with the reason of its last one.
- **Rationale:** PRIN-05 — the halt happens *before* the next spend, not after the invoice. Cancelling a call that is
  billed anyway only throws its answer away ([ADR 0031](../adr/0031-a-limit-keeps-what-was-paid-for.md), proposed).
- **Implementation note:** spend is counted at the end of each attempt, successful or failed. The check runs when
  a node completes, which is when others can start, and before each further attempt of a node: before the wait
  between attempts, and again after it. So a run can pass a cost or token limit by the attempts already running,
  at most one for each node, plus one call to finish a cut answer (REQ-BUDGET-05). Duration cuts a call in the
  middle (REQ-BUDGET-04). A resumed run (every approval is one) is the same execution: the
  cost and tokens recorded by earlier segments seed its tracker, and it halts before dispatching anything if
  they already cross a limit. Duration is seeded the same way (REQ-BUDGET-04); until M2.14 it restarted per
  segment. `BudgetExceeded` names the limit that was crossed in `dimension` (`cost`, `tokens`, `duration`).
- **Delivered by:** M1.3 (halt mechanics), M1.4 (real cost feed). **Verified by:**
  `TestBudgetExceededHalts`, `TestFailedSpendCanExhaustBudget`, `TestResumeContinuesRecordedBudget`,
  `TestALimitKeepsWhatWasPaidFor`, `TestALimitStopsFurtherAttempts`,
  `TestALimitCrossedDuringAWaitStopsTheNextAttempt` (M2.22);
  _pending_ M1.4 real-cost test.

### REQ-BUDGET-02 — Early warning
When cumulative spend crosses 80% of any budget dimension, the engine shall emit `BudgetWarning` exactly
once for that dimension. When an execution ends above a limit that stopped nothing, it shall emit one more
`BudgetWarning`, with that limit in `dimension`, also when it failed or was cancelled. One that pauses shall not: it
goes on, and its limit still holds.
- **Delivered by:** M1.3; the limit by name in M2.22. **Verified by:** covered within scheduler tests (warn threshold
  in `budgetTracker`); explicit test _pending_ M1.4; `TestALimitKeepsWhatWasPaidFor`,
  `TestAFailedRunSaysThatItPassedItsLimit`.

### REQ-BUDGET-03 — Accurate per-call accounting
When a model call completes, the engine shall record input/output tokens and compute cost from the
provider's published rates, aggregated per node and rolled up per execution (feeding REQ-METRIC-01). This
holds whether or not the call's output clears its contract: a rejected attempt was still billed.
- **Prices** are a table in `core/cost/accounting.go`, with the date it was read. A model that costs more above a
  length of prompt is priced that way for the whole call, and a name with a release date costs what the model costs. A
  model without a published price counts as $0, which is right for a model on this computer and wrong for a hosted one
  that is missing from the table: a limit in dollars does not stop it. A limit in tokens does.
- **Implementation note:** a rejected attempt's spend travels with its error (`engine.WithSpend`).
  - A node that later succeeds reports the total of all its attempts on `WorkerFinished`.
  - A node that fails reports the spend of its rejected attempts on `Failure` (`costUsd`/`tokens`).
  - `Retry` carries each attempt's `attemptCostUsd`/`attemptTokens`, for information only.

  Before 2026-10-25, only the final, successful attempt was counted. A call cut off by cancellation or a
  transport error returns no usage, so it still cannot be priced.
- **Delivered by:** M1.4 (`core/cost/accounting.go`). **Verified by:** `cost` package tests; real per-call
  cost surfaced through `NodeResult.CostUSD` (`engine.TestNoMalformedOutputCrossesBoundary` asserts it is
  priced); `cost.TestComputeFollowsThePublishedTable`; `engine.TestRejectedAttemptSpendIsCounted`, `engine.TestFailedNodeSpendIsCounted`.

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

### REQ-BUDGET-05 — An answer cut at its limit is finished
When a model stops because it reached the output limit of the call, the engine shall ask it once more for the rest and
join the two parts before the Contract is checked. The second call shall count as part of the same attempt, in tokens
and cost, and `WorkerFinished` shall carry `continued: true`. An answer cut twice shall fail with the diagnostic
`output_limit`, which names the setting to raise. Drafting (REQ-AUTHOR-01) shall do the same.
- **Rationale:** the first part is paid for. Asking again from the start pays for it twice and is cut in the same place.
- **Limits:** a server that does not say why it stopped looks like a complete answer, and its Contract decides. An
  answer marked as cut that is whole JSON is kept as it is, with no second call. Two parts that do not join into JSON
  count as an answer cut twice. When the second call fails for a passing reason, the attempt is repeated from the
  start and pays for the first part again.
- **Delivered by:** M2.22. **Verified by:** `engine.TestCutAnswerIsFinished`, `engine.TestWholeAnswerIsNotAskedAgain`,
  `engine.TestAnswerThatStaysCutFails`, `engine.TestSecondCallThatFailsCountsTheFirst`.

### REQ-BUDGET-06 — Raise a limit and go on
When a person resumes an execution with a higher limit, the engine shall record it as `BudgetRaised`, apply it to that
execution only, and go on from where it stopped. It shall refuse a limit that is not above both the one in force and
what is already spent, and a limit of a kind the execution does not have. A raised limit shall hold in every later
resume, whatever the settings say. The definition of the workflow shall not change, and a repeated execution shall
start from the limit of its definition.
- **Rationale:** a run that stops one step before the end should not be paid for twice.
- **Interfaces:** the app raises the limit the run stopped at, whichever it is, and so does `budget` in
  `POST /api/executions/{id}/retry`. `wee run --resume --budget` raises the cost limit.
- **Delivered by:** M2.22. **Verified by:** `engine.TestARaisedLimitGoesOn`, `engine.TestALimitIsRaisedFromTheOneInForce`,
  `server.TestRetryWithARaisedLimit`, `server.TestARaiseFromTheCommandLineStands`,
  `server.TestARaiseCountsFromTheLimitInForce`, `server.TestARaiseAloneStartsNothing`, `core/budget.test.ts`,
  `Recovery.test.tsx`.

### REQ-BUDGET-07 — Do not pay twice for the same prompt
A prompt shall state the answer's format without indentation. When the assistant calls a model again with the same start, WEE shall ask the provider to keep that start, when the provider needs to be asked. A step of a workflow, which usually calls once, shall not ask, because keeping a prompt costs more than sending it. The input tokens of a call shall count everything the model read, from the provider's cache or not, and its cost shall use the price of each part. The assistant shall show how many tokens were reused.
- **Rationale:** the format of an answer was half white space, and each round of the assistant paid in full for what the one before had sent. Anthropic counts cached tokens apart, so a limit would miss them.
- **Delivered by:** M2.23. **Verified by:** `TestOfPricesWhatWasCached` (core/cost), `TestAPromptThatRepeatsIsKept` (core/model/anthropic), `TestStreamHandsOverTheTextAsItIsWritten` (core/model/openai), `TestEachCallRepeatsWhatTheOneBeforeKept` (core/author), `TestCompileSystemStatesSchema` (core/contract), `AssistantPanel.test.tsx`.
