# Spec — Model Routing & Evaluation

**Prefix:** `REQ-ROUTE` · **Status:** DRAFT (M2.14, M2.16, M2.17) · **Principles:** PRIN-01, PRIN-02, PRIN-05, PRIN-09 ·
**Decisions:** [ADR 0018](../adr/0018-model-cascade.md) · **Implementation:** `core/engine/worker_executor.go`
(cascade), `core/eval/` (evaluation, dataset), `cli/cmd/eval.go`, `cli/cmd/watch.go` (M2.14); `core/server` watch and evaluation job endpoints (M2.16)

Not every step of a workflow needs the most capable model. A Worker that classifies, extracts, or reviews a
narrow slice often clears its Contract on a model ~13× cheaper; a Worker that writes a whole corrected file
often does not. This capability makes that choice **measurable** and **recorded** instead of guessed:

- **Cascade** (runtime): a Worker may declare cheaper-first model tiers; the engine escalates to the next
  tier only when the Contract rejects an output, and records every escalation.
- **Evaluation** (offline): the same recorded inputs are re-run against candidate models — a
  *counterfactual* run — and scored against signals the engine already owns (Contract, agreement with the
  recorded output), producing a scorecard and a **proposed** model change that a human versions.
- **Dataset export**: every recorded model invocation becomes one labeled row — the training data a
  learned router needs.
- **Watcher**: real changes (pull requests and merges into a watched branch) start runs on their own, so
  the record fills with production traffic instead of re-runs of one demo change.

Model choice stays a property of a **versioned definition**. Nothing here changes a Worker's model behind a
human's back: the engine owns the loop (PRIN-03), the record owns the truth (PRIN-01).

## Cascade

### REQ-ROUTE-01 — Cascade declaration
A Worker's `model` may declare an ordered `cascade` list of further `{provider, model, params}` tiers, tried
after the primary model. Cascade entries shall not themselves declare a cascade, and validation shall reject
a Worker whose `cascade` is longer than its `contract.maxRetries` (a tier no retry can reach is a
configuration error, not a silent no-op).
- **Rationale:** PRIN-02 (explicit over implicit), ADR 0018. The cascade is part of the Worker definition, so
  it participates in the content hash, versioning, and cache key like any other field.
- **Delivered by:** M2.14. **Verified by:** `registry.TestCheckCascade`, `serialize.TestRoundTrip/worker`, `domain.TestSchemaDrift`, `WorkerEditor.test.tsx` (tier editor).

### REQ-ROUTE-02 — Escalate on contract violation only
If a Worker's output violates its Contract and the Worker declares a cascade, then the engine shall make the
next contract retry on the next cascade tier (staying on the last tier once the list is exhausted), carrying
only the validation errors as feedback (REQ-CONTRACT-02). Transient provider errors shall retry on the
**same** tier. Every tier draws from the execution's single duration allowance (REQ-BUDGET-04): no tier is
started once it is spent.
- **Rationale:** a Contract violation is a deterministic, verifiable failure signal; a rate limit says
  nothing about the model's ability. Bounded by `contract.maxRetries`, so a cascade is never an open loop.
- **Delivered by:** M2.14. **Verified by:** `engine.TestCascadeEscalatesOnContractViolation`, `engine.TestTransientErrorStaysOnTier`, `engine.TestCascadeStaysOnLastTier`.

### REQ-ROUTE-03 — Every escalation is recorded
When the engine escalates to a new tier, it shall emit `ModelEscalated`, right after that attempt's `Retry`,
with the attempt number, the `from` and `to` `{provider, model}`, the reason, and the rejected attempt's
cost and tokens. `WorkerFinished` and `Failure` shall carry the `provider` and
`model` of the attempt that produced (or last failed) the output, so "which model answered" is answerable
from the log alone. The step on the canvas shall name the model that took over, and say why.
- **Rationale:** PRIN-01. Without it, replay and audit cannot tell which tier produced an artifact.
- **Delivered by:** M2.14. **Verified by:** `engine.TestCascadeEscalatesOnContractViolation`, `engine.TestCascadeStaysOnLastTier`, `engine.TestNoCascadeNamesTheModel`, `live.test.ts`, `EventList.test.tsx`, `Canvas.test.tsx`.

## Evaluation

### REQ-ROUTE-04 — Counterfactual evaluation over recorded inputs
When asked to evaluate a Worker version against candidate models, the evaluator shall find every recorded,
successfully finished invocation of that Worker in the workspace, rebuild its exact inputs from the artifact
store by hash, and run them against each candidate with the Worker otherwise unchanged. It shall not write
to the original executions, the node cache, or any Worker definition. An input the Worker already saw in
an earlier invocation is evaluated once, and an invocation whose rebuilt input differs from its recorded
context hashes is skipped with that reason. When the invocations were answered by more than one model, the
caller shall name the reference model, and only its invocations are cases; otherwise the evaluator refuses
and names the models. When the caller names executions, only their invocations are cases, the report
records that list, and an execution without a finished invocation of the Worker is refused.
- **Rationale:** this is **not** re-execution (REQ-REPLAY-02 promises a byte-identical graph); swapping the
  model is a different question — "what would have happened?" — and is kept a separate operation so replay's
  guarantee stays undiluted. Re-runs of one pull request would otherwise count as separate samples.
- **Delivered by:** M2.14. **Verified by:** `eval.TestEvaluateRecordedInvocations`,
  `eval.TestReferenceIsChosenNotMixed`, `eval.TestExecutionFilter`.

### REQ-ROUTE-05 — Scorecard
The evaluator shall report, per candidate: sample size, Contract pass rate, agreement rate with the recorded
output on the JSON paths the caller names (with a 95% Wilson interval), mean cost, mean end-to-end latency
(every attempt and its Contract validation, as cost counts every attempt), and total tokens, plus one row
per (invocation × candidate). An output that fails the Contract counts as a disagreement; a call that
fails for another reason, such as an unreachable provider, is counted apart and left out of both rates.
The report shall be persisted in the workspace and each candidate output stored content-addressed
(REQ-ARTIFACT).
- **Rationale:** a pass rate on 12 samples is not a pass rate on 1,200; the interval makes the sample size
  impossible to ignore. Agreement with the recorded output treats the production model as the reference:
  the question is whether a cheaper model would have produced what was actually accepted.
- **Delivered by:** M2.14. **Verified by:** `eval.TestEvaluateRecordedInvocations`, `eval.TestWilson`.

### REQ-ROUTE-06 — Evaluation spend cap
The evaluator shall stop dispatching once cumulative spend reaches the caller's cap (default US$ 0.50) and
mark the report `partial`, naming how many invocations were not run. A call already started finishes, so
spend can pass the cap by at most one call. A cancelled evaluation also keeps its report, marked `partial`
and `cancelled`, with the spend of the calls that finished.
- **Rationale:** PRIN-05 — an evaluation is N × M model calls; it must never become a silent bill.
- **Delivered by:** M2.14. **Verified by:** `eval.TestSpendCapStopsDispatch`,
  `eval.TestCancelKeepsThePartialReport`.

### REQ-ROUTE-07 — Recommendation is a proposal, never a mutation
The evaluator shall name the cheapest candidate whose pass rate meets the caller's threshold and whose
agreement interval's lower bound meets the agreement threshold, and present it as a proposed Worker
change — same Worker, model swapped, next version. For each candidate it shall report how many cases at
the observed agreement would bring the lower bound to the threshold, and when no candidate qualifies it
shall name the closest one. It shall never apply the change.
- **Rationale:** PRIN-03/versioning — a model change is a definition change; a human versions it, with the
  scorecard as recorded evidence. This closes the feedback loop without an autonomous one. The lower
  bound keeps a small sample from carrying a proposal: two agreeing cases out of two clear an 80% point
  estimate but have an interval of 34%–100%.
- **Delivered by:** M2.14. **Verified by:** `eval.TestRecommendationIsAProposal`.

## Dataset

### REQ-ROUTE-08 — Routing dataset export
The engine shall export, as JSONL, one row per recorded Worker invocation (source `production`) and per
evaluation result (source `counterfactual`): execution id, node, Worker ref, provider, model, attempts,
escalated, context hashes, tokens, cost, latency, Contract outcome, and agreement where measured. Artifact
content shall be excluded unless explicitly requested.
- **Rationale:** these rows are the labels a learned router trains on ("did model X clear this input?").
  Hashes-only by default because a Worker's inputs can carry source code or secrets (NFR-SEC).
- **Delivered by:** M2.14. **Verified by:** `eval.TestExportDatasetWritesProductionAndCounterfactualRows`, `eval.TestExportDatasetIncludesContentOnlyWhenRequested`; rows conform to `schemas/routing-dataset-row.schema.json` through `validate.KindRoutingDatasetRow`.

## Surfaces

### REQ-ROUTE-09 — CLI surface
Evaluation shall be available as `wee eval` and dataset export as `wee dataset export`, each a thin caller of
`core/eval`.
- **Rationale:** the CLI is available to local workflows and CI. The workspace HTTP surface
  (REQ-ROUTE-13) follows after the CLI and uses the same evaluator.
- **Delivered by:** M2.14. **Verified by:** `wee eval`: `cmd.TestEvalFromTheTerminal`; `wee dataset export`:
  `cmd.TestDatasetExportFromTheTerminal`.

### REQ-ROUTE-14 — Evaluation report export for labeled cases
When a caller supplies a versioned rubric and an independently annotated cohort, the evaluator shall export
the paired results in the versioned format that Evaluations reads (REQ-UI-25). It shall preserve candidate
identity, expected and observed labels, missing or skipped outcomes, measured cost and latency, and trace
identifiers where available. The unlabeled scorecard shall remain available for Contract and agreement
metrics. A production model's prior decision shall never be substituted for an independent annotation.

When supplied, a dataset split manifest, external training observations, and validation-selected routing
metadata shall be associated by their dataset and model identities. A held-out report shall identify the
frozen test split and the source of its labels. Optional measurements and evidence without a verified
association shall be omitted. The portable export shall exclude source content by default.
- **Delivered by:** M2.14. `eval.ExportLabeledReport` writes the v1 Evaluations report shape from an
  explicitly annotated cohort. `wee eval annotate`, the workspace annotation API/UI, and the SDK helper
  persist the independent labels and refresh the labeled report without rerunning a model.
  **Verified by:** `eval.TestExportLabeledReportUsesIndependentAnnotations` and
  `eval.TestExportLabeledReportRejectsMissingIndependentAnnotation`. Acceptance remains: load a report
  produced by the CLI in Evaluations and trace a case back to its recorded input. Test a partial report and
  real optional evidence from the same dataset and candidate. Verify that a missing annotation never
  produces a labeled quality claim.

## Watcher

### REQ-ROUTE-12 — Change watcher
The watcher shall poll the configured GitHub repositories and start runs for two event kinds. It runs
inside `wee serve` (2026-12-05, owner decision), which starts runs through the same path as `POST /api/run`
and keeps the ledger beside the executions it links to; a `wee watch` command is a client of the same
configuration and ledger:
- **`pull_request`**: a pull request opened or updated, keyed by (repo, number, head SHA). The run receives
  the pull request URL.
- **`merge`**: new commits on a watched branch, keyed by (repo, branch, new head SHA). The run receives the
  GitHub compare API URL (`…/repos/<owner>/<repo>/compare/<last dispatched head>...<new head>`), the input
  `change-risk` takes, so pushes and merges that never went through a pull request are covered too. At most
  one run per watch is active; commits that land meanwhile are covered by the next compare.

Each watch entry names its repo, event kind (and branch, for `merge`), the workflow to run, and the input
that receives the URL. Behavior:
- **Polling, conditional:** requests carry the last `ETag`, so an unchanged repo costs no rate limit. The
  token, when set, needs read access only.
- **At most once per key:** the watcher records a durable claim in the workspace (`watch/state.json`)
  before requesting a run. The first poll of a branch records its head and runs nothing. After a restart,
  an unchanged or already dispatched head is skipped. If the service may have accepted a request whose
  response was lost, reconcile it against recorded runs or expose the unresolved dispatch for review before
  another submission for that key.
- **Rule gate:** before starting a run, rules may skip the event: draft, bot author, docs-only change, diff
  over a line limit, or the watcher's daily spend cap reached (summed from the runs it started, read back
  from the API). Every skip is recorded in the state with the rule that fired.
- **Exploration:** a configured fraction of gated-out events (default 0) runs anyway and is recorded as
  `exploration`, so the gate's own skips get labels too.
- **Read-only toward the forge:** the watcher never writes to GitHub. Any write back is a node in the
  workflow it starts, behind that workflow's approval checkpoint (M2.5).
- **Rationale:** the record today is 38 executions, most of them re-runs of one pull request. That is enough
  to rank models per Worker and not enough to learn routing per input; real traffic is the missing input.
  The watcher adds no engine change: it only starts runs. It polls because a local machine cannot receive
  webhooks without a public tunnel. It moved into the service so the workspace can manage watches without a
  second process (REQ-ROUTE-15).
  Exploration exists because a router trained only on what the gate let through learns to agree with the
  gate.
- **Delivered by:** M2.14. The `merge` and `pull_request` kinds, ETag polling, durable claims with restart
  reconciliation, the daily spend cap, configurable draft/bot/docs-only/diff gates, deterministic exploration,
  read-only access, and the `wee watch` client are implemented. Verified by
  `server.TestBranchWatchStartsOneRunPerNewHeadAcrossRestart`, `server.TestBranchWatchHonorsDailySpendCap`,
  `server.TestReconcileSettlesClaimedWatchDispatch`, `server.TestPullRequestWatchAppliesGatesAndDeduplicatesHead`,
  and `server.TestPullRequestGatesAndExploration`.

### REQ-ROUTE-15 — Watcher configuration and status in the workspace
When a local workspace user saves, pauses, or resumes a branch watch, the watcher shall use the same
configuration and durable dispatch ledger as `wee watch`. It shall validate the source connection and
declared workflow input, expose the last successful check and observed commit, and report starts, rule
skips, failures, and unresolved dispatches with the triggering commit. A started workflow shall carry the
watch source and a linkable execution ID. Credentials shall be resolved through the existing connection
configuration and excluded from watch status and trigger records.
- **Delivered by:** M2.16 for branch watches, pulled forward on 2026-12-05: `/api/watches` (create with a
  baseline check, pause, resume, check now, remove), the Branch watches panel, and the trigger shown in
  History. **Verified by:** the server tests under REQ-ROUTE-12 and `BranchWatches.test.tsx`. The live
  acceptance against an isolated repository with a container recreation is still to be recorded.

### REQ-ROUTE-16 — Triage event kinds
The watcher shall also accept two read-only event kinds: **`issue`**, an issue opened, keyed by (repo,
number), whose run receives the issue URL; and **`workflow_failure`**, a failed CI workflow run, keyed by
(repo, run ID, attempt), whose run receives the run URL. Both follow REQ-ROUTE-12's dedupe, rule gate, and
spend cap.
Both take the bot-author gate and exploration; branch, draft, docs-only, and diff-size options do not apply
and are refused. The first check records what already exists and runs nothing.
- **Delivered by:** M2.17, with `wee watch create` and the GitHub watches form. **Verified by:**
  `server.TestEventWatchStartsOneRunPerKeyAcrossRestart`,
  `BranchWatches.test.tsx`.

## Template catalog

### REQ-ROUTE-17 — Routing-ready template catalog
Each template shipped in the workspace catalog shall declare at least one Worker whose Contract has discrete
fields usable as agreement paths (REQ-ROUTE-05), name an independent label source for those fields, and name
its trigger (a watch event kind or a manual input). A label source shall be a deterministic check or a
human decision recorded outside the run, never the run's own output.
- **Rationale:** the catalog is where routing and evaluation get their data. A template whose output cannot
  be compared or labeled cannot show whether a cheaper model is good enough.
- **Delivered by:** M2.17. Each template README states the three under "Measuring it", and
  `examples.TestCatalogTemplatesCanBeMeasured` fails when one is missing or names a field or trigger that does
  not exist. `dependency-audit` and `test-generator` have no discrete field, so they left the gallery and stay
  in `examples/`.

## Workspace evaluation jobs

### REQ-ROUTE-13 — SDK and HTTP evaluation surfaces
When a user starts an evaluation from the workspace, the HTTP surface shall call the same evaluator as
`wee eval` with a pinned source cohort, candidates, and spend cap. The service shall expose the job's
progress and outcome by stable ID, support cancellation, and make completed or partial reports available
after a restart. On interruption it shall preserve accounted spend and observed results, and expose the
job as interrupted unless it can resume without repeating work. Opening a saved report shall not dispatch
model calls. An SDK entry point may later call the same evaluator.
- **Delivered by:** M2.14 for the HTTP surface (pulled forward from M2.16 on 2026-12-08). The SDK entry
  point remains in the backlog. A job that a stopped service left running is shown as interrupted; it does
  not resume. **Verified by:** `server.TestEvalJobFromTheWorkspace`,
  `server.TestEvalJobCancelAndInterruption`.
- **Acceptance:** open the produced report from the evaluation history after service recreation and verify
  that partial results, the spend cap, and source execution links agree with the recorded job.

## Backlog (no delivering milestone yet)

### REQ-ROUTE-10 — Verifier-judged evaluation · backlog
The evaluator may score candidates with a declared verifier Worker in addition to Contract and agreement.

### REQ-ROUTE-11 — Learned per-invocation routing · backlog
A Worker may delegate tier choice to an external router per invocation; the decision (model, score,
router version) is recorded and replay reads the recorded decision, never re-calling the router.
