# Spec — Workflow Runtime

**Prefix:** `REQ-RUNTIME` · **Status:** DELIVERED (M1.3; REQ-RUNTIME-07 in M2.5; REQ-RUNTIME-08 in
M2.4; REQ-RUNTIME-09 in M2.19) except resume-budget note · **Principles:** PRIN-01, PRIN-02, PRIN-05 ·
**Implementation:** `core/engine/`

The runtime executes a workflow graph deterministically: goroutine-native scheduling, dependency-driven
dispatch, bounded concurrency. The *engine* owns control flow — retries, branching, halting are engine
decisions, never model decisions (PRIN-05).

### REQ-RUNTIME-01 — Dependency-driven parallel dispatch
The engine shall dispatch a node when — and only when — all of its incoming edges are active, running
independent ready nodes concurrently up to the configured worker-pool size (default 4).
- **Rationale:** parallel lanes are the point of a graph; an AND-join keeps merges deterministic (PRIN-01).
- **Delivered by:** M1.3. **Verified by:** `TestDiamondParallelism`.

### REQ-RUNTIME-02 — Conditional edges
When a node finishes, the engine shall evaluate each outgoing edge's optional `{path, op, value}` predicate
against the node's artifact (dotted-path lookup, ops: eq, ne, gt, gte, lt, lte, exists, truthy); an edge
whose predicate is false is inactive, and a node with no active incoming path is skipped, cascading.
- **Rationale:** branching is data-driven and auditable, not model-driven (PRIN-05); evaluator is
  hand-rolled on `encoding/json` (PRIN-07, EXECUTION §1a gjson entry).
- **Delivered by:** M1.3. **Verified by:** `TestConditionalEdgeSkipsAndRuns`, `TestEvalCondition`,
  `TestEvalConditionErrors`.

### REQ-RUNTIME-03 — Retry classes with exponential backoff
If a node execution fails with a **transient** error, then the engine shall retry it with exponential
backoff up to the node's retry limit; **contract-violation** errors follow the contract feedback path
(REQ-CONTRACT-02); **fatal** errors (the default class) fail the node immediately without retry. The
backoff starts at 1 s by default and doubles per transient retry up to 30 s, raised to a provider's
`Retry-After` when that is longer; contract-violation retries do not wait.
- **Rationale:** PRIN-05 — the engine decides retries; unclassified errors must not silently burn spend.
- **Delivered by:** M1.3 (classes + backoff); M1.4 wires contract violations; the backoff became the
  default for every caller in DX-02. **Verified by:** `TestRetryOnTransientError`,
  `TestTransientRetriesBackOffByDefault`, `TestContractViolationRetriesDoNotBackOff`.

### REQ-RUNTIME-04 — Failure policies
If a node exhausts its retries, then the engine shall apply the node's failure policy: `fail-execution`
(default — halt, mark execution failed), `continue` (independent branches proceed; execution still reports
failed), or `fallback-node` (run the named dedicated fallback node instead). A fallback node shall never be
scheduled as an ordinary root.
- **Delivered by:** M1.3. **Verified by:** `TestFailurePolicyContinue`, `TestFailurePolicyFallback`.

### REQ-RUNTIME-05 — Cooperative cancellation without leaks
When the execution's context is cancelled (SIGINT, API, deadline), the engine shall stop dispatching, emit
`Cancelled`, persist partial state, and join every worker goroutine before returning — no goroutine leaks,
and in-flight nodes interrupted by the cancellation are not misreported as node failures.
- **Delivered by:** M1.3. **Verified by:** `TestCancellationNoGoroutineLeak`.

### REQ-RUNTIME-06 — Resume from record
When asked to resume an execution, the engine shall reconstruct state from the frozen snapshot and event
log alone, treat every node with a recorded `WorkerFinished` as done (reusing its persisted artifact), and
execute only the remainder, appending to the same log.
- **Rationale:** PRIN-01 (the record is the state), PRIN-05 (finished work is never paid for twice).
- **Known limitation (accepted, MVP):** budget accounting restarts from zero on resume — prior spend is not
  recounted. Still open: M2.0 did not address it, and M2.2's control-plane work leaves it unchanged by
  design (ADR 0012 Consequences).
- **Delivered by:** M1.3. **Verified by:** `TestResumeSkipsFinishedNodes`.

### REQ-RUNTIME-07 — Persistent human approval before mutation
When a workflow reaches its first mutating tool operation, the runtime shall pause before dispatch, persist
an approval checkpoint in the execution record, and continue only after an explicit approval tied to that
execution and checkpoint; rejection shall terminate the path without invoking the tool. A decision shall be
recorded only by a caller that can resume the execution, so a control-plane decision on a run it cannot
resume (one started from the Go SDK) is refused and the checkpoint stays pending.
- **Rationale:** a model may propose a change, but control of repository mutation remains with the human by
  default (PRIN-05). Persistence prevents a server restart or disconnected UI from changing the decision.
- **Delivered by:** M2.5 (Safe Mutations; M1.16 superseded — see PHASE-2-PLAN.md historical status).
  **Verified by:** `engine.TestMutatingToolPausesBeforeToolCalledUntilApproved`,
  `TestRejectedApprovalFailsWithoutToolCalled`, `TestUnattendedMutationOptInBypassesApproval`,
  `server.TestApprovePendingMutationSurvivesRestartAndResumes`,
  `TestRejectPendingMutationFailsWithoutToolCalled`, `TestStaleApprovalCheckpointIsConflict`,
  `TestDecisionOnARunTheServerCannotResumeRecordsNothing`.

### REQ-RUNTIME-09 — Request changes at an approval checkpoint
When a reviewer requests changes at an approval checkpoint that has a revision target, the runtime shall
record the request with its feedback, re-run the revision target and its downstream nodes with the target's
previous output and the feedback of every round in that Worker's context, reuse every other finished node,
and pause again at the resulting checkpoint. The revision target is the node named by the gated node's
`revise` field, or else its only direct upstream Worker node. A checkpoint without a revision target shall
offer only approval and rejection. The runtime shall refuse a fourth change request for the same revision
target in one execution, and a rejection may carry a reason. Any later resume of the execution, including
one after a restart that interrupted the revision, shall re-run the target rather than reuse the output the
reviewer asked to change.
- **Rationale:** a proposal that is almost right should be corrected where it was produced, without paying
  again for the steps that fed it ([ADR 0019](../adr/0019-request-changes-at-approval-checkpoints.md)).
- **Delivered by:** M2.19. **Verified by:** `engine.TestChangeRequestRevisesOnlyTheTargetAndApprovesTheNewProposal`
  (only the target re-runs, its model request carries the feedback past its context policy, the cache does
  not return the pre-feedback output, the new checkpoint pauses the run), `engine.TestUnchangedProposalIsRequestedAgain`,
  `engine.TestRevisionTarget`, `engine.TestResumeAfterAChangeRequestRevisesTheTarget`, and
  `server.TestRequestChangesRevisesTheWorkerUntilTheBound` (restart, fourth request refused).

### REQ-RUNTIME-08 — Structured runtime diagnostics
When a runtime failure or retry is reported through existing events (`Retry`, `Failure`,
`ContractViolation`, `BudgetExceeded`, cache-degraded `CacheMiss`), the payload shall include a structured
diagnostic with subsystem kind, stable code, node id where applicable, operation, message, and likely fix.
The original error shall remain unwrap-able for engine callers, including through the error a run returns
when a node fails.
- **Rationale:** M2.4's robust-runtime goal — common failures must point to the exact node and likely fix
  without changing the frozen event catalog.
- **Delivered by:** M2.4. **Verified by:** `diagnostic.TestWrapPreservesCauseAndPayload`,
  `engine.TestRetryOnTransientError`, `engine.TestArtifactLimitFailureNamesNodeAndLikelyFix`,
  `engine.TestCacheHitWithMissingArtifactEmitsDiagnosticMiss`,
  `tool.TestInvokeRejectsBadInputBeforeExecute`, `engine.TestNodeFailureKeepsItsDiagnostic`.
