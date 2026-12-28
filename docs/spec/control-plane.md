# Spec — Local Control Plane

**Prefix:** `REQ-CTRL` · **Status:** DRAFT (delivery M2.2) · **Principles:** PRIN-01, PRIN-02, PRIN-05,
PRIN-10 · **Decisions:** ADR 0012 (control-plane persistence and run-control model) ·
**Implementation:** `core/server/`, `cli/cmd/serve.go`

`wee serve` is the durable local service: a client (the UI, an API caller) starts, controls, and inspects
executions through it, and it survives being killed and restarted. It is still a pure client of the event
log for *history* (PRIN-02) — the control plane adds process-local liveness and on-disk settings, never a
second record of what happened. The requirements below hold whether the service is driven from the UI or
directly over HTTP.

### REQ-CTRL-01 — Durable service across restarts
When `wee serve` restarts, the service shall reconstruct completed executions, resumable state, persisted
settings, the cache index, and its derived execution index from disk alone, losing none of them.
- **Rationale:** PRIN-01 (the record is the state) — a local service a developer uses weekly cannot forget
  its history on every restart.
- **Delivered by:** M2.2. **Verified by:** `settings.TestSaveLoadRoundTrip`,
  `server.TestSettingsRoundTripSurvivesRestart`, `server.TestReconcileMarksInterruptedRunCancelled`, plus the
  M2.2 kill/restart walkthrough recorded in PHASE-2-PLAN.md (executions + settings survive; the
  interrupted run reconciles to cancelled).

### REQ-CTRL-02 — In-flight registry and orphan reconciliation
While an execution it started is in flight, the service shall hold a cancel handle for it; and on startup,
if an execution has an `ExecutionStarted` event, its log does not end with an `ExecutionFinished` (no
terminal event yet, or a resume after a pause or failure recorded events after the last one), and it is not
in the live registry, the service shall reconcile it to a terminal, resumable state (appending a `Cancelled`
event from the existing catalog) and shall never report it as silently running or as still paused.
- **Rationale:** PRIN-02 — an interrupted run must not masquerade as live; reuses REQ-RUNTIME-05's
  cancellation path and REQ-EVENT-01's closed catalog (no new event type — ADR 0012).
- **Delivered by:** M2.2; interrupted resumes by M2.19. **Verified by:**
  `server.TestReconcileMarksInterruptedRunCancelled` (idempotent), `server.TestCancelInFlightRunFinalizesCancelled`,
  `server.TestRestartDuringARevisionLeavesTheRunResumable`, and the M2.2 walkthrough (a hard-killed in-flight
  run is `cancelled`, `running:false` after restart).

### REQ-CTRL-03 — Run controls over the API
The service shall expose start, cancel, retry-failed, retry-from-node, resume, replay, clear-cache (for a
workflow or a node), and export-execution-bundle controls, each mapping to an existing core capability
without becoming a second source of truth. A retry may carry a higher `budget` for that execution (REQ-BUDGET-06), and
the event stream shall add what each AI step is writing when a client asks with `?words=1` (REQ-RUNTIME-12).
- **Rationale:** PRIN-06 — the control plane orchestrates existing engine behavior (REQ-RUNTIME-05 cancel,
  REQ-RUNTIME-06 resume, REQ-REPLAY replay, REQ-CACHE clear), it does not re-implement it.
- **Delivered by:** M2.2. **Verified by:** `server.TestRetryReusesFinishedUpstreamNoDoublePay`,
  `server.TestCancelInFlightRunFinalizesCancelled`, `server.TestCancelNotRunningIs409`,
  `server.TestCacheClearByExecutionNode`, `server.TestBundleDownloadReturnsTar`,
  `engine.TestResumeFromReexecutesNodeAndDownstream`, `cache.TestDeleteRemovesOnlyNamedKeys`,
  `replay.TestExportBundleContainsSnapshotEventsArtifacts`, `ui RunControls.test.tsx`.

### REQ-CTRL-04 — Retry and resume never re-pay for finished work
When retrying a failed node or resuming an execution, the service shall reuse every completed upstream
node's persisted artifact and every cached node, re-executing and re-charging only the remaining work.
- **Rationale:** PRIN-05 — finished work is never paid for twice; the control-plane surface must preserve
  REQ-RUNTIME-06's guarantee, not bypass it.
- **Delivered by:** M2.2. **Verified by:** `server.TestRetryReusesFinishedUpstreamNoDoublePay` (A reused,
  B re-runs once), `engine.TestResumeFromReexecutesNodeAndDownstream`, `engine.TestResumeSkipsFinishedNodes`.

### REQ-CTRL-05 — Settings persist as references, never secrets
The service shall persist settings — provider references and base URLs, default budget, cache mode,
workspace root, and template paths — under the workspace, and shall never write secret key material to
disk; secrets remain env/keychain references (PRIN-10).
- **Rationale:** PRIN-10 — a durable service must remember its configuration without ever serializing a
  secret; consistent with M1.14e's in-memory secret model (ADR 0012 does not reverse it).
- **Delivered by:** M2.2. **Verified by:** `settings.TestSecretValueNeverPersisted`,
  `settings.TestSaveLoadRoundTrip`, `server.TestSettingsRoundTripSurvivesRestart`,
  `ui SettingsModal.test.tsx` (durable-settings save), and the M2.2 walkthrough (settings.json holds only the
  env-var NAME, never a key value).

### REQ-CTRL-06 — Progress and liveness without polluting the log
While an execution runs, the service shall surface derived progress (completed and total nodes, currently
running nodes) and a liveness signal over the live transport, and shall not write heartbeat or progress
entries into the append-only, hash-chained event log.
- **Rationale:** a long run must never look silently stuck (PRIN-02), but the closed catalog (REQ-EVENT-01)
  and the hash chain (PRIN-09) stay free of non-semantic noise — progress is derived from existing events,
  not recorded as new ones (owner decision 2026-07-21, ADR 0012).
- **Delivered by:** M2.2. **Verified by:** `server.TestDeriveProgress` (counts + running set folded from
  events), `ui RunControls.test.tsx` (progress + liveness readout); the closed catalog is unchanged
  (`domain.TestSchemaDrift`, REQ-EVENT-01).

### REQ-CTRL-07 — Per-run budget and cache overrides
When starting a run, the service shall accept an optional per-run budget and cache mode, apply them to that
run, and record them in the frozen execution snapshot.
- **Rationale:** PRIN-05 — spend limits and reuse policy are visible and editable before a run and recorded
  for audit (REQ-EVENT-04 is already the home of frozen per-run config).
- **Delivered by:** M2.2. **Verified by:** `server.TestEffectiveCacheAndBudgetPrecedence` (request >
  settings > default), `server.TestRunStartsExecutionAndReturnsID` (run params, incl. resolved cache/budget,
  recorded).

### REQ-CTRL-08 — Workflow library persistence
The service shall list, read, save, rename, duplicate, and delete workflows stored in the workspace with
their Workers. Each save shall produce a new content-addressed version, and earlier versions shall remain
readable. Writes shall follow NFR-CTRL-01. Workflows shall survive a restart and a container recreation
with the same volumes. Deleting a workflow shall keep the executions that recorded it. The service shall keep the
approvals that stand (REQ-RUNTIME-11) with the entry and outside the workflow definition, take one back on
request, drop those of a step that is gone, and give none to a duplicate.
- **Rationale:** UI-edited workflows otherwise live only in browser state and are lost on reload.
- **Delivered by:** M2.18. **Verified by:** `server.TestLibraryLifecycleSurvivesRestart` (create, unchanged
  save, new version, rename, duplicate, restart, version read-back by hash, delete),
  `server.TestLibraryRejectsInvalidWorkflowsAndPaths`, `server.TestImportTemplateTwiceKeepsBothCopies`,
  `server.TestAnApprovalCanStandForLaterRuns`.

### REQ-CTRL-09 — Tool catalog and workflow permissions
The service shall list the built-in tools with their name, version, input schema, and output schema, and,
for a workflow, the sandbox its tool steps run under: the workspace root, the allowed terminal commands and
HTTP hosts, and the timeout. The listing shall be read-only and shall never include a secret.
- **Rationale:** the editor can only build tool steps the engine will accept if it reads the same schemas
  and allowlists the engine enforces (REQ-TOOL-01, REQ-TOOL-03).
- **Partly delivered by:** M2.18: `GET /api/workflows/{id}` reports the sandbox as `access`. The tool listing
  with its schemas is in the backlog (UX1.4). **Verified by:** `TestLibraryGetReportsToolAccess`,
  `TestToolAccessMatchesWhatARunAllows`.

### REQ-CTRL-10 — Step test runs
When a client asks to test one step of a workflow, the service shall record a new execution that runs only
that step, with its upstream steps treated as finished using their outputs from the newest recorded execution of the
workflow in which they did the same thing as now, as ADR 0022 describes. The execution shall record which
source it used, keep approval checkpoints and budget limits, and be excluded from run metrics, evaluation
cohorts, and dataset exports. When no source exists, the service shall refuse with the reason.
- **Delivered by:** M2.23, with ADR 0022. Values the client supplies stay in the backlog (UX1.3).
  **Verified by:** `TestStepTestRunsOneStep`, `TestStepTestRefusesOutputsThatNoLongerFit`,
  `TestStepTestAllowsAnotherModelBefore`, `TestStepTestKeepsApprovals` (core/engine), `TestAStepRunsAlone`
  (core/server), `TestStepTestsAreNotCases` (core/eval).

### REQ-CTRL-11 — Settings reach the next run and a resumed run
When an execution starts, resumes, continues after a decision, or is re-executed, the service shall use the
settings saved at that moment, without a restart: keys, provider addresses, connections, cache mode, default cost
limit, and workspace root. It shall keep the workflow, its Workers and its inputs as the execution recorded them, what
the request chose for that run, and the workflow's own cost limit. The workspace root shall only reach a workflow
whose `wee.yaml` names `WEE_WORKSPACE_ROOT`, and the service shall refuse one that is not a folder.
- **Rationale:** a person changes a setting because a run just failed; paying again for the finished steps, or
  restarting the server, is not how to apply it ([ADR 0030](../adr/0030-settings-reach-a-resumed-run.md), proposed).
- **Delivered by:** M2.18. **Verified by:** `cmd.TestSettingsReachTheNextRunAndResume`,
  `server.TestResumeReadsTheCacheModeAgain`, `server.TestResumeReadsAConnectionAgain`, and
  `server.TestSettingsRefuseAWorkspaceRootThatIsNoFolder`.

### REQ-CTRL-12 — Go back to a version
When a client asks to go back to a saved version of a workflow, the service shall save that version again as the newest
one, and shall delete none. The client shall name the version it saw as the current one; when another was saved since,
the service shall refuse and change nothing. It shall check the version like any workflow before it saves it. The
history shall say which entries went back. For a version that AI wrote it shall keep what the person asked for, what the
assistant said about it, up to 2,000 characters each, the model, and whether the person corrected the draft.
- **Rationale:** a change by AI is easy to accept and was hard to take back. A history that only grows makes going back
  safe too.
- **Delivered by:** M2.23. **Verified by:** `TestAnEarlierVersionComesBack` (core/server), `VersionHistory.test.tsx`,
  `AssistantPanel.test.tsx`.

### REQ-CTRL-13 — One public address
When it is started with a public address, the service shall serve the pages and requests of that one address besides the
loopback ones, and shall go on refusing every other. The address shall be `https`, name one host and have no path. The
service shall say that the API has no login, so whoever forwards the port keeps it private.
- **Rationale:** a forwarded port has an address of its own, which the guards against other sites refuse.
- **Delivered by:** M2.25. **Verified by:** `TestPublicURLOpensOneAddress` (core/server).

### NFR-CTRL-01 — Crash-safe persistence
The service shall write `settings.json` and any cached index with a temp-then-rename sequence, such that a
process crash mid-write leaves the previous durable state intact rather than a truncated file.
- **Rationale:** PRIN-01 — "durable local service, not a fragile demo server" (M2.2) requires that an
  ill-timed kill never corrupts persisted state.
- **Delivered by:** M2.2. **Verified by:** `settings.TestSaveLeavesNoTempFiles` (temp-then-rename commits
  atomically, no stray temp); the same write path backs run params (`server` writeRunParams).
