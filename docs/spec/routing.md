# Spec — Model Routing & Evaluation

**Prefix:** `REQ-ROUTE` · **Status:** DRAFT (M2.14) · **Principles:** PRIN-01, PRIN-02, PRIN-05, PRIN-09 ·
**Decisions:** [ADR 0018](../adr/0018-model-cascade.md) · **Implementation:** `core/engine/worker_executor.go`
(cascade), `core/eval/` (evaluation, dataset), `cli/cmd/eval.go`, `cli/cmd/watch.go` (M2.14)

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
from the log alone.
- **Rationale:** PRIN-01. Without it, replay and audit cannot tell which tier produced an artifact.
- **Delivered by:** M2.14. **Verified by:** `engine.TestCascadeEscalatesOnContractViolation`, `engine.TestCascadeStaysOnLastTier`, `engine.TestNoCascadeNamesTheModel`, `live.test.ts`, `EventList.test.tsx`.

## Evaluation

### REQ-ROUTE-04 — Counterfactual evaluation over recorded inputs
When asked to evaluate a Worker version against candidate models, the evaluator shall find every recorded,
successfully finished invocation of that Worker in the workspace, rebuild its exact inputs from the artifact
store by hash, and run them against each candidate with the Worker otherwise unchanged. It shall not write
to the original executions, the node cache, or any Worker definition.
- **Rationale:** this is **not** re-execution (REQ-REPLAY-02 promises a byte-identical graph); swapping the
  model is a different question — "what would have happened?" — and is kept a separate operation so replay's
  guarantee stays undiluted.
- **Delivered by:** M2.14. **Verified by:** _pending_.

### REQ-ROUTE-05 — Scorecard
The evaluator shall report, per candidate: sample size, Contract pass rate, agreement rate with the recorded
output on the JSON paths the caller names (with a 95% Wilson interval), mean cost, mean end-to-end latency
(every attempt and its Contract validation, as cost counts every attempt), and total tokens, plus one row
per (invocation × candidate). The report shall be persisted in the workspace and each candidate output
stored content-addressed (REQ-ARTIFACT).
- **Rationale:** a pass rate on 12 samples is not a pass rate on 1,200; the interval makes the sample size
  impossible to ignore. Agreement with the recorded output treats the production model as the reference:
  the question is whether a cheaper model would have produced what was actually accepted.
- **Delivered by:** M2.14. **Verified by:** _pending_.

### REQ-ROUTE-06 — Evaluation spend cap
The evaluator shall stop dispatching once cumulative spend reaches the caller's cap (default US$ 0.50) and
mark the report `partial`, naming how many invocations were not run.
- **Rationale:** PRIN-05 — an evaluation is N × M model calls; it must never become a silent bill.
- **Delivered by:** M2.14. **Verified by:** _pending_.

### REQ-ROUTE-07 — Recommendation is a proposal, never a mutation
The evaluator shall name the cheapest candidate whose pass rate and agreement meet the caller's thresholds
(or state that none does), and present it as a proposed Worker change — same Worker, model swapped, next
version. It shall never apply the change.
- **Rationale:** PRIN-03/versioning — a model change is a definition change; a human versions it, with the
  scorecard as recorded evidence. This closes the feedback loop without an autonomous one.
- **Delivered by:** M2.14. **Verified by:** _pending_.

## Dataset

### REQ-ROUTE-08 — Routing dataset export
The engine shall export, as JSONL, one row per recorded Worker invocation (source `production`) and per
evaluation result (source `counterfactual`): execution id, node, Worker ref, provider, model, attempts,
escalated, context hashes, tokens, cost, latency, Contract outcome, and agreement where measured. Artifact
content shall be excluded unless explicitly requested.
- **Rationale:** these rows are the labels a learned router trains on ("did model X clear this input?").
  Hashes-only by default because a Worker's inputs can carry source code or secrets (NFR-SEC).
- **Delivered by:** M2.14. **Verified by:** _pending_.

## Surfaces

### REQ-ROUTE-09 — CLI surface
Evaluation shall be available as `wee eval` and dataset export as `wee dataset export`, each a thin caller of
`core/eval`.
- **Rationale:** the CLI is the door CI and the watcher already use. The SDK and HTTP doors (REQ-ROUTE-13)
  were moved to the backlog on 2026-12-03 to make room for the watcher; keeping the logic in `core/eval`
  means adding them later is wiring, not a rewrite.
- **Delivered by:** M2.14. **Verified by:** _pending_.

## Watcher

### REQ-ROUTE-12 — Change watcher
`wee watch` shall poll the configured GitHub repositories and start runs on a running `wee serve`
(`POST /api/run`) for two event kinds:
- **`pull_request`**: a pull request opened or updated, keyed by (repo, number, head SHA). The run receives
  the pull request URL.
- **`merge`**: new commits on a watched branch, keyed by (repo, branch, new head SHA). The run receives the
  compare diff URL (`…/compare/<last seen head>...<new head>.diff`), so pushes and merges that never went
  through a pull request are covered too.

Each watch entry names its repo, event kind (and branch, for `merge`), the workflow to run, and the input
that receives the URL. Behavior:
- **Polling, conditional:** requests carry the last `ETag`, so an unchanged repo costs no rate limit. The
  token, when set, needs read access only.
- **At most once per key:** state lives in the workspace (`watch/state.json`), so a restart or an unchanged
  poll starts nothing. The first poll of a branch records its head as the baseline and runs nothing (no
  backfill).
- **Rule gate:** before starting a run, rules may skip the event: draft, bot author, docs-only change, diff
  over a line limit, or the watcher's daily spend cap reached (summed from the runs it started, read back
  from the API). Every skip is recorded in the state with the rule that fired.
- **Exploration:** a configured fraction of gated-out events (default 0) runs anyway and is recorded as
  `exploration`, so the gate's own skips get labels too.
- **Read-only toward the forge:** the watcher never writes to GitHub. Any write back is a node in the
  workflow it starts, behind that workflow's approval checkpoint (M2.5).
- **Rationale:** the record today is 38 executions, most of them re-runs of one pull request. That is enough
  to rank models per Worker and not enough to learn routing per input; real traffic is the missing input.
  The watcher is a client of the API, as CI already is, so it adds no trigger store to the server and no
  core change. It polls because a local machine cannot receive webhooks without a public tunnel.
  Exploration exists because a router trained only on what the gate let through learns to agree with the
  gate.
- **Delivered by:** M2.14. **Verified by:** _pending_.

## Backlog (no delivering milestone yet)

### REQ-ROUTE-10 — Verifier-judged evaluation · backlog
The evaluator may score candidates with a declared verifier Worker in addition to Contract and agreement.

### REQ-ROUTE-11 — Learned per-invocation routing · backlog
A Worker may delegate tier choice to an external router per invocation; the decision (model, score,
router version) is recorded and replay reads the recorded decision, never re-calling the router.

### REQ-ROUTE-13 — SDK and HTTP evaluation surfaces · backlog
Evaluation may also be offered as `sdk.Evaluate` and `POST /api/evals` (with `GET /api/evals/{id}`), calling
the same `core/eval` function as `wee eval`.
