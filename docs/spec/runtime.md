# Spec — Workflow Runtime

**Prefix:** `REQ-RUNTIME` · **Status:** DELIVERED (M1.3; REQ-RUNTIME-07 in M2.5; REQ-RUNTIME-08 in
M2.4; REQ-RUNTIME-09 in M2.19; REQ-RUNTIME-10 and REQ-RUNTIME-11 in M2.18; REQ-RUNTIME-12 in M2.22) · **Principles:** PRIN-01, PRIN-02, PRIN-05 ·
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
execute only the remainder, appending to the same log. The spending of the earlier part shall count against the
budget. A caller may change the run options that are not part of the workflow, such as the cache mode (REQ-CTRL-11);
the workflow and its inputs shall stay as recorded.
- **Rationale:** PRIN-01 (the record is the state), PRIN-05 (finished work is never paid for twice).
- **Delivered by:** M1.3. **Verified by:** `TestResumeSkipsFinishedNodes`, `TestResumeContinuesRecordedBudget`.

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

### REQ-RUNTIME-10 — Approve a proposal with an edit
When a person changes the text of a proposed write and approves it, the runtime shall put that text in the
output of the AI step that wrote it, record it as a new output that names the one it replaces, and write it
without asking again. If the edited output breaks that step's contract, then the runtime shall refuse the edit
with the reason and leave the checkpoint pending. A checkpoint shall offer an edit only when the whole text it
writes comes from one AI step's output. The runtime shall not call a model or repeat a finished step for an
edit, and steps that run later shall read the edited output.
- **Rationale:** correcting one word should not cost a model call and a second review, and the record must still
  say who wrote what ([ADR 0026](../adr/0026-approve-with-an-edit.md), proposed).
- **Delivered by:** M2.18. **Verified by:** `engine.TestApprovingAnEditedWrite`,
  `engine.TestOnlyAWholeWorkerOutputCanBeEdited`, `server.TestApproveWithAnEdit`, and
  `eval.TestCasesKeepWhatTheStepSaw` (an evaluation still judges each step on what it read and wrote).

### REQ-RUNTIME-11 — Approvals that stand for later runs
Where a person let an approval stand, the runtime shall dispatch the same step of the same saved workflow without
pausing when its tool, operation and resolved input are the ones approved. The text that a write carries may
differ, and nothing else may. The runtime shall record that approval as granted, with the change and with the
execution and time the person gave it in, and shall not record a request. When any other part of the input
differs, or when a person rejected or returned that step earlier in the execution, the runtime shall pause as
REQ-RUNTIME-07 says. Saving a version in which the step is gone or does something else shall take the approval back. A
workflow definition shall not be able to hold a standing approval.
- **Rationale:** a workflow that runs often should not ask the same question every time, and a yes to one action
  must not become a yes to another ([ADR 0027](../adr/0027-approvals-that-stand.md), proposed).
- **Delivered by:** M2.18. **Verified by:** `engine.TestAStandingApprovalCoversOneStepAndAnyTextItWrites`,
  `engine.TestAStepSentBackAsksWhateverStands`, `server.TestAnApprovalCanStandForLaterRuns` (after a restart, taken
  back, gone with its step or when it does something else, not in a copy), and `server.TestOnlyASavedWorkflowKeepsAnApproval`.

### REQ-RUNTIME-12 — What a step is writing
While an AI step waits for its model, the runtime shall offer the reasoning and the answer as they arrive to a caller
that asks for them, and shall say when a new attempt starts. They shall not be recorded: the event log keeps the
finished answer. The model shall be called in the same way with a caller that listens and with none, so a step gives
the same result, tokens and record. The runtime shall end a call when the model sends nothing for five minutes, or for
the timeout of its connection when that is longer, and when its reasoning and answer together pass 1 MB.
- **Rationale:** a call can take a minute, and a person cannot tell a slow model from a stuck one.
- **Limits:** a model that keeps writing is not slow, so only the duration limit of the workflow bounds the time of a
  call. A server that streams without a count of tokens leaves that step with zero tokens and cost. One that does not
  stream answers at once, and there is nothing to watch.
- **Delivered by:** M2.22. **Verified by:** `server.TestAStepIsWatchedWhileItWrites`,
  `server.TestLiveWordsStaySmallAndCurrent`, `engine.TestAStepIsTheSameWatchedOrNot`,
  `openai.TestStreamEndsAModelThatNeverStops`, `anthropic.TestStreamEndsAModelThatNeverStops`,
  `anthropic.TestStreamStillWorksWhereTheServerDoesNotStream`.

### REQ-RUNTIME-08 — Structured runtime diagnostics
When a runtime failure or retry is reported through existing events (`Retry`, `Failure`,
`ContractViolation`, `BudgetExceeded`, cache-degraded `CacheMiss`), the payload shall include a structured
diagnostic with subsystem kind, stable code, node id where applicable, operation, message, and likely fix.
The original error shall remain unwrap-able for engine callers, including through the error a run returns
when a node fails.
- When a tool knows what went wrong, its own message and likely fix shall reach the person, with no general hint
  added to them. A failed web request shall name the host, say what the server answered, and what to do about it.
- When a step needs a key that is not set, the failure shall name the key first, and say that a resume is enough once
  it is saved.
- **Rationale:** M2.4's robust-runtime goal — common failures must point to the exact node and likely fix
  without changing the frozen event catalog.
- **Delivered by:** M2.4. **Verified by:** `diagnostic.TestWrapPreservesCauseAndPayload`,
  `engine.TestRetryOnTransientError`, `engine.TestArtifactLimitFailureNamesNodeAndLikelyFix`,
  `engine.TestCacheHitWithMissingArtifactEmitsDiagnosticMiss`,
  `tool.TestInvokeRejectsBadInputBeforeExecute`, `engine.TestNodeFailureKeepsItsDiagnostic`,
  `engine.TestToolFailureKeepsTheToolsOwnHint`, `engine.TestUnfilledInputSaysWhatToDo`,
  `http.TestFailedStatusSaysWhatToDo`.
