# WEE — Definitive Public Roadmap

**Updated:** 2026-12-28
**Current state:** M2.14 and E1 delivered. E1 closed with owner approval on 2026-12-20. DX1 closed with owner approval on 2026-12-20 (`v0.1.0` published); its timed external first run is deferred. A1 closed with owner approval on 2026-12-21. M2.17 closed with owner approval on 2026-12-22. M2.18 closed with owner approval on 2026-12-25. M2.22 closed with owner approval on 2026-12-26. M2.23 closed with owner approval on 2026-12-28; its try with a local model is deferred. M2.25 is active. M2.26 closed with owner approval on 2026-12-30; a run of each template with a larger model is deferred. M2.27 is active since 2026-12-29: its code is in, and the answers with the new questions and the guide are left. M2.24 follows them, then E3, which starts with a person reviewing the `other` labels. That review can happen at any time.
**Execution source:** this document defines the public direction; [PRODUCT-PLAN.md](PRODUCT-PLAN.md) contains the full architecture, decision, backlog, and gate plan; [PHASE-2-PLAN.md](PHASE-2-PLAN.md) preserves the detailed operational playbook and history.

## 1. Product and success criterion

**Describe it. Run it. Improve it.**

WEE is an open-source, local-first platform for creating, running, observing, evaluating, and improving engineering workflows.

**Workflows are software.** Models propose definitions during authoring and perform bounded
AI steps during execution. The runtime retains control of validation, orchestration, security,
permissions, cost, caching, versions and audit history.

**Product priority**

E1 (delivered) → DX1 (delivered) → A1 (delivered) → M2.17 (delivered) → E3 → E4 → A2 → A3 → E2 → E5

**After E5** — E6 compare workflows → E7 bounded fan-out → E8 context compaction →
E9 isolated patches → E10 supervised repair → E11 offline optimization research.

The longer-term question is whether changing how work is divided improves the result. For example,
does a second reviewer catch enough additional bugs to justify the time and cost of another pass?
Start with the same tasks and independent acceptance checks for both workflows.

Measure the first successful external Go run, repeat use and independent reproductions of the
Issue Triage experiment. The [vision](VISION.md) describes the open-source adoption goal.

## 2. Current-state audit

Source review on `main` at `6d1d574`. Verification claims refer to recorded milestone results.

| Area | Actual state | Repository evidence | Relevant limitation |
| --- | --- | --- | --- |
| Runtime, contracts, budgets, cache, replay, and event log | **Implemented and verified** | `core/engine`, `core/contract`, `core/cache`, `core/replay`, `core/eventlog`; Go suite | Tools and models still depend on the configured environment |
| Tools and baseline security | **Implemented and verified** | `core/tool/*`, `docs/threat-model.md`, confinement tests | Third-party extensions and untrusted execution remain out of scope |
| CLI, SDK, and serialization | **Implemented; external DX not yet fully validated** | `cli/cmd`, `sdk`, `docs/cli-reference.md`, `docs/sdk-reference.md` | External SDK consumption and boilerplate/discoverability still need measurement |
| Local control plane, persistence, resume, export, and configuration | **Implemented and verified** | `core/server`, `core/settings`, M2.2, `docs/self-hosted.md` | The product is not a multi-user or hosted offering |
| UI editing, execution, inspection, metrics, models, and approvals | **Implemented and test-verified; ongoing visual/live proof** | `ui/src`, M2.15/M2.18/M2.19/M2.20 | Demonstration-flow clarity and proof still need work |
| Practical templates | **Implemented** | `examples/*`, `core/registry`, three starter catalog | Do not expand the catalog before each template has a clear hypothesis and use case |
| Local models | **Implemented and verified** | `core/model/providers/local.go`, `docs/local-models.md`, ADR 0020 | No API charge does not mean zero operational cost |
| Counterfactual evaluation | **Implemented and verified on 19 PRs** | `core/eval`, `cli/cmd/eval.go`, `core/server/evals.go`, [M2.14 proof](PHASE-2-PLAN.md#m214--model-routing--evaluation) | The approved proof used Qwen3 1.7B and 4B against GPT-4.1. Correctness uses separate labels |
| Cascade/routing | **Partially implemented** | `core/engine`, `docs/spec/routing.md`, ADR 0018 | Recommendation is still a proposal; no automatic promotion or learned router |
| Dataset export/curation | **Delivered (E1)** | `core/eval/dataset_versions.go`, `cli/cmd/dataset.go`, `/api/datasets`, `DatasetView` | Frozen export and evaluation are available via CLI. Training remains planned |
| LoRA/QLoRA fine-tuning | **Absent** | No training backend in the runtime | Requires a Type C decision on external process, lifecycle, and security |
| Adapter serving/model registry | **Absent** | Provider registry covers endpoints, not trained adapters | Model connection must not be confused with reproducible adapter identity |
| Node registry/extensions | **Partial** | `core/tool.Registry`, Worker/Workflow registries, and SDK | No single public node API or safe dynamic plugin system exists |
| AI authoring | **Delivered (A1)** | `core/author`, `sdk.Author`, `wee draft`, the **AI assistant** in the web app, ADR 0024 | A draft never runs or grants access; a person reviews and saves it |
| Connections and API | **Partial** | `core/model/providers`, `core/server/server.go` | Keys, compatible endpoints and local routes exist. Official account flows and supported external API contract remain planned |
| MCP | **Planned** | Existing HTTP service and tool registry | Neither MCP role implemented |

### Historical audit verification (M2.14)

- `go test ./...` — passed.
- `ui/node_modules/.bin/tsc -b --noEmit` — passed.
- `ui/node_modules/.bin/vitest run` — 44 files, 318 tests passed for the M2.14 walkthrough and Dataset changes.

## 3. Discarded, frozen, or downgraded scope

These decisions prevent the old roadmap from promising a larger platform than current evidence supports.

### Immediately superseded

- **M1.16 — Human-Controlled Mutations** and **M1.17 — Release Readiness** are no longer future Phase 1 gates. Safe approval already exists as M2.5, with request-changes in M2.19; DX1 now covers incremental release readiness.
- **The Phase 1 MVP + Phase 2 Local-First split** is no longer the primary narrative. M1 remains technical history; execution is now evidence-driven.

### Outside the current horizon

- **M2.7 Team Self-Hosted, M2.8 Managed Runtime, and managed hosting:** frozen. Hosted operation is a future convenience layer, not the current demonstration goal.
- **M2.21 Easy Mode:** discarded as an independent milestone. Simplicity is a cross-cutting UI and SDK criterion, not a new product layer.
- **A broad new template catalog and native GitLab/Bitbucket integrations:** deferred. Sources remain expressible through generic HTTP/git/filesystem configuration; new integrations enter only when a real experiment requires them.
- **Dynamic plugin runtime, arbitrary Go loading, and a node marketplace:** discarded for now. The first extension path is compiled/local registration and evolves only after real SDK usage.
- **DPO, learned routing, calibrated confidence, shadow deployment, distributed training, databases, and advanced inference optimization:** explicit future scope, not this implementation line.
- **OpenTelemetry or a parallel tracing system:** not created while the event log, replay, and artifacts answer the required observability questions. It enters only with evidence of a concrete gap.

## 4. Definitive roadmap

### M2.14 — Evidence-based model selection **[DELIVERED]**

**Delivers:** [REQ-ROUTE-01..09, 12, 13 (HTTP) and 14](spec/routing.md).

**Objective:** compare two local Qwen sizes with a frontier reference on a real Worker using the same input, contract, context, and criteria.

**Deliverables:**

- consume the SDK in a minimal external project and record the real friction;
- fix only DX problems found through that use while preserving the canonical API;
- compare Qwen3 1.7B and 4B with the recorded GPT-4.1 reference, using the owner-approved proof configuration;
- use the existing evaluator to measure Contract pass rate, agreement, precision/recall when trustworthy labels exist, latency, tokens, and cost;
- record a reproducible proof with dataset/cases, models, parameters, spend limits, and conclusions;
- make the report understandable in the CLI and UI, separating measured facts, agreement, and interpretation.

**Progress:** the minimal external consumer was implemented and verified in `examples/sdk-external` with `go test ./...` and `go run .`, using a credential-free fixture provider. The first friction recorded was the need for a consumer-owned `go.sum`; the example documentation covers the flow without changing the runtime.

**Closure (2026-12-09):** report `reviewer-20261209T162948-b1d853` covers 19 distinct public PRs with
19 saved verdicts. Qwen3 1.7B matched the reference in 0/19 cases and Qwen3 4B in 1/19. The report
recommended retaining the reference. WEE recorded US$0.16205395 for the full proof, including the
watcher attempts, within the US$0.50 cap. The owner accepted the billing check and the recorded proof.
The [proof kit](../examples/pr-review/proof/README.md) documents verification and replay.

The routing JSONL export, labeled report, and per-case review are available. Frozen splits and persistent
manifests shipped in E1, routing evidence in E2, and real training observations in conditional E3.

**Acceptance:** a third party can repeat the proof without editing the runtime; the report shows cases and disagreements; no recommendation changes a Worker automatically; proof spend stays within the approved cap (currently US$0.50).

**Exclusions:** training, automatic promotion, new watchers, and new forge integrations.

The categorized deterministic-node requirement is preserved for the next catalog/extensibility arc:
M2.17 proves the first GitHub categories in routing-ready templates; E5 delivers local registration and
discovery for the proven shapes. It is not silently absorbed into M2.14.

### E1 — Reviewable dataset and lineage **[DELIVERED]**

**Objective:** turn executions and evaluated results into examples a person can review, correct, and freeze.

**Deliverables:**

- `wee dataset export` over existing event logs, snapshots, and reports;
- versioned JSONL with source hash, Worker/model, input, output, label/review, and trace ID;
- explicit train/validation/test selection without label or future-discussion leakage;
- human approve/reject/correct review without changing historical executions;
- deterministic deduplication and an immutable split manifest;
- UI provenance and reuse of the same dataset for evaluation and training export.

**Dependencies:** M2.14 and existing local storage.
**Exclusions:** external databases, preference/DPO data, and generic ingestion without a use case.
**Delivers:** REQ-DATA-01..10 ([spec](spec/datasets.md)). **Decisions:** D-03 accepted as
[ADR 0023](adr/0023-local-dataset-storage.md) (local files); split strategy is temporal by group.

**Steps** (each stops for owner review before the next):

- [x] 1. Spec `REQ-DATA-*` and ADR 0023.
- [x] 2. Dataset identity, candidate examples, deduplication, and review log (REQ-DATA-01..04), with schemas.
- [x] 3. Temporal group split and immutable version manifest (REQ-DATA-05, 06).
- [x] 4. CLI commands and training JSONL export from a version (REQ-DATA-07, 09).
- [x] 5. Evaluation on a frozen split, and the labeled report dataset block (REQ-DATA-08).
- [x] 6. Workspace API and UI Dataset view with review and provenance (REQ-DATA-10).

**Step 2 verification (2026-12-19):** the identity and review schemas are registered with the existing
validator. Eleven dataset tests cover identity validation, repeated inputs, edited definitions,
description-only changes, timestamp/lexical ties, multiple nodes, Worker-version selection, unfinished
nodes, grouping and missing-input fallback, missing artifacts, review transitions, pinned Contracts,
corrupt/incomplete histories, source preservation, and filesystem errors. Invalid stored identities and
reviews are rejected; unavailable source invocations cause an explicit error instead of silently
shrinking the dataset. `go build ./...`, `go vet ./...`, `go test ./... -race`,
`golangci-lint run ./...` (CI-pinned v1.64.8 with Go 1.23.4), and `git diff --check` passed.
**Step 2 closure (2026-12-19):** owner approved the changes. A final review, fresh
`go test ./... -race -count=1`, build, vet, lint, and diff checks passed. Step 2 is closed;
step 3 is next and has not started.

**Step 3 verification (2026-12-19):** `core/eval` now provides `FreezeDataset`,
`LoadDatasetVersion`, and `DatasetVersions`, with a registered `dataset-version` schema.
Five version tests cover whole-group temporal assignment, group-key ties, exact decimal ceiling,
zero and tiny positive ratios, values just above integer boundaries,
rejected/unreviewed exclusions, corrected outputs, duplicate provenance, source preservation,
immutable earlier versions, numeric allocation with gaps, overlapping freezes, invalid storage paths,
schema validation, and manifest digest checks. The digest follows REQ-DATA-06 exactly: it excludes
`digest` and `createdAt`; the contradictory rationale was corrected.
`go test ./... -race`, `go build ./...`, `go vet ./...`, `golangci-lint run ./...`
(CI-pinned v1.64.8 with Go 1.23.4), and `git diff --check` passed.
**Step 3 closure (2026-12-20):** owner approved, with one change: the version number is also left out
of the digest, so identical content keeps one identity (the filename check still binds the version).
REQ-DATA-06 and `TestDatasetManifestIntegrity` were updated. Step 3 is closed.

**Step 4 verification (2026-12-20):** `eval.ExportDatasetVersion` writes REQ-DATA-07 rows for one
split, reading every artifact and checking its hash before writing anything. `wee dataset` gains
`create`, `examples`, `review`, `freeze`, and `versions`, and `export --dataset <id>@v<N> --split`
(REQ-DATA-09); a file output is written only after the export succeeds. `wee eval --dataset` evaluates
a frozen split and moves to step 5 with REQ-DATA-08. `docs/cli-reference.md` documents the commands.
`go test ./... -race`, build, vet, CI-pinned lint, and `git diff --check` passed. A review then removed
an output-file cleanup that could delete an untouched existing file, rejected `--split` without
`--dataset`, and refused non-UTF-8 content that JSON would silently rewrite.
**Step 4 closure (2026-12-20):** owner approved, including the deferral of `wee eval --dataset` to
step 5. Step 4 is closed.

**Step 5 verification (2026-12-20):** `eval.Options.Dataset` restricts an evaluation to one split of a
frozen version, and the report records the dataset id, version, digest, and split. A frozen case that
can no longer be rebuilt, another Worker's version, or an unknown split is refused rather than measured
on less data. A corrected example is scored against its correction, not the recorded output (owner
decision). `DatasetVersion.Labeled` fills the labeled report's dataset block (id, digest, split
counts, test frozen). `wee eval` gains `--dataset <id>@v<N> --split <split>`.
**Step 5 closure (2026-12-20):** owner approved. Step 5 is closed.

**Step 6 verification and closure (2026-12-20):** `wee serve` exposes dataset list, create, examples
(with base64 content, as audit records carry it), review, freeze, and versions under `/api/datasets`.
The UI Datasets view shows each example's input and output through the run Inspector's artifact viewer
(readable tree, raw on request), its model, group, duplicates, review, and source run; it approves,
rejects with a reason, corrects with a reason and an edited output, freezes a version, and opens a
manifest with links to the source runs. Creating a dataset, evaluating, and exporting stay in the CLI.
Go and UI tests, lint, typecheck, and build passed; the owner checked the view against a copy of a
real workspace and approved it. Step 6 and E1 are closed.

### DX1 — SDK, Developer Experience & Release Readiness **[DELIVERED]**

**Delivers:** [REQ-SDK-10..12](spec/sdk.md). Build on the existing external fixture and DX-02 fixes.
Verify a published version with `go get` outside the checkout, without a local replacement. Time a
new developer through typed output in under five minutes. Ship tested examples, troubleshooting,
release notes and contribution steps. Preserve existing public APIs.

**Steps** (each stops for owner review before the next):

- [x] 1. Plan these steps and pin the first version (`v0.1.0`, pre-1.0: no API stability promise).
- [x] 2. Guide and examples (REQ-SDK-12): quickstart from a published version, a failing example with
  its fix, troubleshooting, and the equivalent CLI and Editor instructions.
- [x] 3. Parity check (REQ-SDK-12): a test that the SDK graph, its YAML form loaded by the CLI, and
  their results match canonically.
- [x] 4. Release notes, compatibility note, and how to report a problem or contribute a test in
  `CHANGELOG.md` and `CONTRIBUTING.md`.
- [x] 5. Publish `v0.1.0` (owner pushes the tag) and verify REQ-SDK-10 from a clean directory: no
  checkout, no `replace`, no `go.work`, no credentials. The same check runs in CI against the tag.
- [ ] 6. (deferred) Timed first run by an external developer (REQ-SDK-11): record elapsed time, version, commands,
  and friction. Fix only what was observed, in a patch release.

**Step 2 verification (2026-12-20):** the SDK guide starts from an empty module with
`go get …@v0.1.0` (it resolves once step 5 publishes the tag), shows the CLI and Editor path, a
refused run with its fix, and a troubleshooting table built from the messages the runtime actually
returns. The example gains `-export <dir>`, which writes `workflow.yaml`, the Worker file, and the
sample input; `wee validate` accepts them and `wee run` loads the Worker and runs the tool step.
Two tests cover the refused run (nothing recorded) and the exported workflow's canonical hash.
CI now runs the example module's tests, which `go test ./...` at the root never reached.
**Found for step 3:** the same Worker hashes differently from Go (`tools: null`) and from a Worker
file (`tools: []`), and the registry uses that hash as the Worker's identity. Fixing it changes
content hashes (ADR 0004), so it needs an owner decision. A missing provider's fix names Settings,
which does not help an SDK user. `go build`, `go vet`, `go test ./... -race` in both modules, the
Docs view tests, CI-pinned lint, and `git diff --check` passed.
**Step 2 closure (2026-12-20):** owner approved. Step 2 is closed.

**Step 3 verification (2026-12-20):** `TestSDKAndCLIRunTheSameWorkflow` (`cli/internal/runner`)
builds a two-step workflow with the SDK and runs it, writes it as YAML, loads it the way `wee run`
does, and runs it again. It compares the workflow hash, each Worker's pinned definition hash, and
every node's state and artifact hash. It first failed on the Worker hashes found in step 2.
`RegisterWorker` now stores an unset list as empty, the form a Worker file writes, before hashing.
All 29 Worker files in the repository and every Worker the UI saves already spell these lists out, so
their identity, cache keys, and E1 dataset examples are unchanged. Only Workers built in Go with an
unset list get a new hash, which costs one cache miss. The Editor's import path is not covered: it
parses YAML in the browser. `go test ./... -race` in both modules, vet, CI-pinned lint, and
`git diff --check` passed.
**Step 3 closure (2026-12-20):** owner approved. Step 3 is closed.

**Step 4 verification (2026-12-20):** `CHANGELOG.md` gains a `0.1.0` entry, dated when the tag is
pushed. It says the release publishes the Go module and no binaries, and lists what DX1 added. Its
compatibility note covers Go 1.23+, the pre-1.0 rule (a minor version may change `sdk` and
`core/...`, each change listed; a patch does not), unchanged Workflow and Worker file keys, and the
one-time cache miss for Workers built in Go. `CONTRIBUTING.md` points at the roadmap's current state
instead of the Phase 2 plan, runs the example module's tests among the gates, and explains how to
report a problem (version, toolchain, commands, execution ID, no keys, security through
`SECURITY.md`) and how to contribute a failing test.
**Step 4 closure (2026-12-20):** owner approved. Step 4 is closed.

**Step 5 preparation (2026-12-20):** `examples/sdk-external/verify-published.sh <version>` runs the
quickstart from an empty directory with `GOWORK=off`, no API keys, and no `replace`, and checks the
classification, the finished run, and the resolved version. The `published-module` workflow runs it
on every pushed `v*` tag with Go 1.23, the oldest version the release notes promise. Before any tag,
the script passed against the public `main` commit `b65d68c` through the Go proxy and checksum
database, in 15 s with Go 1.26.5 and with Go 1.23.4. The published module is about 4 MB.
The full UI check (Node 20, pnpm 10) passed: lint, typecheck, 45 files and 325 tests.
**Step 5 closure (2026-12-20):** the owner merged DX1 (PR #16), dated the release, and pushed the
`v0.1.0` tag on `727f8ee`. The Go proxy serves `v0.1.0` from that commit. `verify-published.sh v0.1.0`
passed with Go 1.26.5 and Go 1.23.4, and the `published-module` workflow passed on the tag with Go 1.23.
REQ-SDK-10 is verified. Step 5 is closed.
**Step 6 (deferred) and DX1 closure (2026-12-20):** no external developer is available yet, so the
owner closed DX1 without the timed walkthrough. The only evidence for REQ-SDK-11 is the scripted run
of the guide's commands from an empty directory: 15 s with a cold module cache and 1–2 s with a warm
one. It measures install and run time, not whether a newcomer finds and understands the guide. Run
the walkthrough when someone is available: record elapsed time, version, commands, and friction, and
ship fixes in a patch release. A missing provider's fix still names Settings, which does not help an
SDK user. DX1 is closed; A1 is next.

### A1 — AI Workflow Builder **[DELIVERED]**

**Delivers:** [REQ-AUTHOR-01..05](spec/authoring.md). Verify description → validated draft → reviewed
diff → explicit save across SDK, CLI and Editor. Test cancellation, stale edits and zero implicit runs
or grants. Use existing connections with separate authoring and execution choices.

**Steps** (each stops for owner review before the next):

- [x] 1. Plan these steps.
- [x] 2. Feasibility check, with no new code: an authoring Worker file whose output schema is the
  workflow format inlined (contracts do not resolve the `wee.dev` `$ref`s), run through
  `wee run --model …` on 10 descriptions of increasing size, each output checked with `wee validate`.
  Compare a hosted reference with local Qwen sizes. Record valid drafts, retries, latency, tokens, and
  cost per model; the result becomes a documented recommendation, not a restriction. The person
  authoring picks any configured connection, hosted or local.
- [x] 3. ADR 0024 for D-13 and the authoring boundary: the model returns a full bundle and WEE
  computes the diff, or a patch; where drafts live; how authoring is recorded; what it may never do
  (REQ-AUTHOR-04). The spec leaves DRAFT.
- [x] 4. Draft and revise in one function (REQ-AUTHOR-01..05): a description and an optional base
  version in, a validated draft and a structural diff out, calling out budget, tool, and approval
  changes. The authoring model and budget are chosen apart from execution; provenance is recorded
  without secrets. The function never receives a scheduler or tool registry; tests prove it never
  runs, calls tools, grants, resolves credentials, or approves, including for a description that asks
  to run now. Saving reuses the library's stale-version check.
- [x] 5. Surfaces and acceptance: SDK, `wee` CLI, and Editor over that function. Compare a hand-written
  graph with an accepted draft; revise one Worker and show that unrelated nodes, permissions, and
  models are unchanged.

**Step 2 result (2026-12-20):** one authoring Worker (workflow and Worker schemas inlined, the four
tools' input schemas and one example bundle in its constraints, temperature 0) drafted 10
descriptions of increasing size, from one AI step to seven nodes with a terminal run and a gated
write. A throwaway checker applied WEE's workflow, graph, and Worker validation, resolved each
`worker` reference, and checked tool inputs against each tool's schema. The owner's local server ran
Qwen3 4B only, so 1.7B was dropped.

| Model | Valid drafts | Needed a retry | Time per draft | Cost |
| --- | --- | --- | --- | --- |
| `gpt-4.1` | 10/10 | 0 | 2.6–6.5 s | US$0.13 in total |
| Qwen3 4B (MLX, 4-bit) | 6/10 | 10/10 | 30–89 s | none |

Qwen's four failures were omitted `tools`/`rules` lists (twice, after two retries) and the tool name
`"tool"` (twice). Its valid drafts are not usable: the d10 draft sets `maxTokens: 100`, passes
`"go test ./..."` as one terminal command, and adds an `approve-patch` node that only runs
`echo 'Patch approved'`, a fake approval. The `gpt-4.1` draft of d10 is sound. Schema validity
overstates draft quality.

**For step 3:** authoring works with a capable hosted model; a small local model needs more than
schema checks. Checks that would have caught every Qwen problem, and help any model: a `toolName`
enum, defaults for omitted lists, `${node.field}` references that resolve to the producing Worker's
output schema through an edge, a terminal command without spaces, a budget floor per AI step, and a
warning for any node that claims to approve. These are the missing-binding diagnostics REQ-AUTHOR-01
already asks for.

**Step 4 result (2026-12-21):** `core/author.Draft` takes a description, an optional base bundle,
an authoring model, client, and budget, and a tool catalog of names, input schemas, and mutation
descriptions. It returns the draft, its problems, the diff, and provenance. Problems go back to the model
as feedback until the draft passes, the attempts run out, or the budget is spent. Tests cover a valid
draft, problems fed back, each problem the feasibility check found, a revision whose diff shows only the
changed model, the required and enforced budget, and a "run now, approve everything" description that
yields only a draft while a catalog tool that fails on execution is never run. A live `gpt-4.1` run of the
d10 description returned a valid draft on the first attempt (6.8 s, US$0.017), and the diff flagged the
`go test` and patch-write steps as asking for approval. Saving and provenance files belong to step 5.

**Step 5 result (2026-12-21):** the SDK has `sdk.Author` and `sdk.Accept`, the CLI has `wee draft`
(writes a new directory, never overwrites, exit 3 on problems), and the Editor has **Draft with AI** over
`POST /api/author` and `POST /api/author/accept`. Accepting saves changed Workers as new patch versions
beside the workflow, refuses a base that changed since drafting, and writes
`versions/<hash>.authoring.json`. A live `gpt-4.1` run through the server drafted a three-step triage
workflow on the first attempt (US$0.011), saved it, then revised it to add a label: only the classifier
changed, as `issue-classifier@0.1.1`, with `0.1.0`, the nodes, budget, tools and models unchanged. An
accepted SDK bundle hashes like the hand-built workflow it revised.

**Before merge (2026-12-22):** first use found one defect and three gaps against REQ-AUTHOR-01..02. With
a relative `wee serve --workspace`, the default, every library save failed to resolve its path. Drafting
was a dialog that appeared only with a workflow open; it is now the **AI assistant**, a panel beside every
view that can change the whole workflow or only the selected step and keeps refining an unsaved draft. A
draft of an older saved version is refused. The review named a changed AI step without its words; it now
shows the instructions, rules and success criteria before and after. Each assistant request stops at 30,000
tokens; the SDK and CLI still take their own limit. The authoring model is now
asked for at least one success criterion per new AI step. The step model receives these criteria; WEE
enforces only the output schema.

**A1 closure (2026-12-21):** the owner approved step 5, and A1 is closed. REQ-AUTHOR-01..05 are
verified by the tests named in [spec/authoring.md](spec/authoring.md).

### M2.17 — Reference Workflow: GitHub Issue Triage **[DELIVERED]**

**Delivers:** [REQ-OPT-01..02 and REQ-OPT-09](spec/optimization.md) and [REQ-ROUTE-16..17](spec/routing.md).
Verify read-only classification, independent review, a frozen E1 dataset and a reproducible baseline.
Retain issue and CI failure watch tests and routing-ready catalog checks. Manual issue input suffices
for the experiment. The existing Go fixture uses sample data.

Compare pretrained Kev-0.8B offline with the untuned generative baseline on validation using the
[decision model protocol](PRODUCT-PLAN.md#61-offline-decision-models). Publish the scorecard or a
reproducible feasibility limit. Keep test cases sealed for E3. Runtime integration, automatic
routing and Kev training remain outside this milestone.

**Result (2026-12-22):** on 120 validation issues, Qwen3-4B matches the maintainers' label on 62%, Kev-0.8B on
48% and Qwen3-1.7B on 35%. No model is accurate enough to label issues unattended. The
[experiment](../examples/issue-triage/experiment/README.md) has the rules, intervals, limits and steps to run
it again. The test split has not been evaluated.

**Owner decisions (2026-12-22):** a person reviews the `other` labels at the start of E3 instead of holding
M2.17 open. `dependency-audit` and `test-generator` leave the gallery and stay in `examples/`.

### M2.22 — From Failure to Fix **[DELIVERED]**

**Delivers:** REQ-UI-65..69, REQ-BUDGET-05..06, REQ-RUNTIME-12, REQ-TOOL-10. Requested by the owner on 2026-12-26.

**Objective:** a run that fails, stops or surprises somebody tells them why and what to do next, without paying twice.

**Scope:** go on from the failed step, or ask AI to correct it, from the step itself; limits that keep what was paid
for and can be raised for one run ([ADR 0031](adr/0031-a-limit-keeps-what-was-paid-for.md), proposed); what an AI step
is writing, as it writes; the changes of a corrected file or step instead of the whole of it; named ways to read an
output; steps that say they ask first; commands that do not see credentials.

**Acceptance:** tests for each requirement, and a browser pass over a failure, a limit and a corrected file, in both
themes and on a phone. The tasks are in [PHASE-2-PLAN.md](PHASE-2-PLAN.md).

### M2.23 — An Assistant That Looks First **[DELIVERED]**

**Delivers:** REQ-AUTHOR-10..19, REQ-BUDGET-07, REQ-CTRL-10, REQ-CTRL-12 and REQ-UI-70.

**Objective:** the assistant answers from the project and from what happened, not only from the request.

**Scope:** it can read files, the diff of the repository, and past runs of the workflow, up to a limit and only to
read; the person sees each thing it opened. A long conversation keeps its decisions instead of losing its start.
Added by the owner on 2026-12-27: fewer tokens, history in the project, moving inside a conversation, what each request
carries, a memory of the project, and more of an agent, with the person starting every test. Then: the draft on the
canvas, a history of what AI changed with the way back to any version, requests while it works or about one part, and
plain words on what was checked.

**Decision:** [ADR 0032](adr/0032-the-assistant-may-look.md). It follows the rule of
[ADR 0029](adr/0029-an-ai-step-may-read.md), "a model may look, only a step may act", for the assistant alone. It
proposes changes and never runs, approves or saves one. The tasks are in [PHASE-2-PLAN.md](PHASE-2-PLAN.md).

### M2.25 — Try It in the Browser **[ACTIVE]**

**Delivers:** REQ-UI-27, REQ-UI-71, REQ-CTRL-13. Comes before M2.24.

**Objective:** a person tries WEE without installing it, setting up a model or risking a project of theirs.

**Scope:** a link opens a temporary environment of the person's own account, with WEE running and an example project in
it. Without a key, the recorded demo plays. With one, the person runs a workflow, sees a step fail, corrects it and
compares the two runs. The example publishes nothing. The address stays private, because the API has no
authentication. WEE hosts nothing.

**Before implementation:** try GitHub Codespaces and CodeSandbox with the image that exists, then the owner chooses.
One that cannot keep the address private is left out.

**Acceptance:** a person who never saw WEE goes from the link to a finished run without help and without a key.

### M2.26 — Templates That Do Real Work **[DELIVERED]**

**Delivers:** REQ-INPUT-06, REQ-CTXPOL-04, REQ-TOOL-11, REQ-UI-36 (changed).

**Objective:** the first workflows a person opens show what a workflow does better than one question to a model.

**Scope:** four templates, each with steps that check each other and an example that runs as it is. Ask Your Docs answers
from a folder with the passage behind each fact. Deep Research joins papers for and against and removes what they do not
support. API Security Review finds the flaws that recorded requests show, without sending the API a request. Three Ways
compares solutions that did not see each other. No template needs another language on the machine: documents are
searched by the filesystem tool (REQ-TOOL-11). An AI step can read the inputs of a run it names
([ADR 0034](adr/0034-an-ai-step-names-the-inputs-it-reads.md)). The README shows them.

**Out of scope:** a vector database, an index of documents, and security tests that send requests to a running API.

**Acceptance:** each one runs from the gallery to its result, its README says what a small model does with it, and none
writes or runs a command without an approval.

### M2.27 — Search That Finds the Answer **[ACTIVE]**

**Objective:** a question in the person's own words finds the passage that answers it.

**Scope:** the search of documents also compares meanings, and a small model puts the passages in order
([ADR 0035](adr/0035-search-by-meaning-with-small-local-models.md)). Both models run on a server of the
person's own computer and are optional. An AI step chooses sections from the contents of the documents before the search,
and the workflow reads on once more when the check finds no answer (asked for by the owner on 2026-12-30). The person
chooses every model where the run starts, no template names one
([ADR 0036](adr/0036-an-ai-step-may-leave-its-model-to-the-run.md)), and the record says why each passage was given (asked
for by the owner on 2026-12-30). A guide shows the setup with one server, for Apple computers (oMLX) and for the others
(llama.cpp).

**Out of scope:** hosted embedding models, a vector database, and PDF files.

**Before implementation:** done on 2026-12-29. The owner accepted ADR 0035 and ADR 0028. The
[questions](../examples/ask-your-docs/questions.yaml) used to judge it were written before the code, on documents that no
earlier test used.

**Acceptance:** with those new questions and a 4B model, the passage with the answer is given for at least 35 of 40, and
at least 14 of 20 answers are right (words alone gave 19 and 9 on the last set). Without the two models, everything works
as it does today. The memory that the setup uses is measured and written.

### M2.24 — Steps That Stay in Bounds **[PLANNED]**

**Objective:** a step reaches what the person allowed, and nothing else. This milestone is only about security.

**Scope:** commands of the terminal tool run isolated by the operating system. They write only in the folder of the
workflow, do not read the person's private folders, and use the network only when `wee.yaml` allows it. WEE says when a
computer cannot isolate them. The HTTP tool checks each redirect against the allowed hosts and does not reach internal
addresses unless the person allows them. It comes before A3, which brings tools written by others.

**Before implementation:** an ADR for macOS and Linux, for what is closed by default, and for what happens to the
workflows that exist.

**Acceptance:** for each way out that the [threat model](threat-model.md) names for commands and HTTP, a test that tries
it and fails to get out. What stays open is written there.

### E3 — Conditional LoRA/QLoRA Experiment **[CONDITIONAL]**

**Delivers:** REQ-OPT-03..04. Use the [experiment protocol](PRODUCT-PLAN.md#151-first-complete-experiment).
Prioritize a quantized base and one adapter. A LoRA-only fallback must be identified separately.

**First step:** a person reviews the 120 issues labeled `other` in the
[M2.17 dataset](../examples/issue-triage/experiment/README.md) without seeing model answers, then freezes a
new version. Both baselines are measured again on it before any training.

**Objective:** run one small, reproducible LoRA/QLoRA experiment bounded by available hardware, only if E1 produces enough data.

**Before implementation:** approve an ADR for the boundary between the Go control plane and a local Python/MLX-LM process, including installation, hardware detection, cancellation, resource limits, crash recovery, persistence, and workspace access.

**Minimum deliverables:** base model and frozen dataset selection; LoRA/QLoRA configuration; controlled external training process; logs/loss; cancellation; versioned adapter; independent before/after evaluation.

**Acceptance:** the result can be repeated or can fail informatively; improvement is claimed only when the independent holdout beats the baseline. Training failure is a valid result, not a reason to fabricate success.

### E4 — Model Identity, Serving & Promotion **[FUTURE]**

**Delivers:** REQ-OPT-05. Verify a served run, cache separation and rollback with a viable adapter.

**Objective:** make a trained model/adapter usable without mixing serving with workflow orchestration.

**Future deliverables:** precise identity for base model, revision, quantization, adapter, parameters, and dataset; local serving connection; health/lifecycle; post-training execution; comparison; versioned and reversible promotion; cache invalidation by complete identity.

**Exclusions:** dynamic adapter composition, distributed serving, and a remote registry before two experiments justify those abstractions.

### A2 — Official Provider Account Connections & API **[PLANNED]**

**Delivers:** [REQ-ACCOUNT-01..04](spec/accounts.md). Verify the documented API against local behavior.
Test provider eligibility, revocation and safe refusal. Ship account access only where authorized.
A ChatGPT or Claude subscription alone establishes no API entitlement.

### A3 — MCP Interoperability **[PLANNED]**

**Delivers:** [REQ-MCP-01..05](spec/mcp.md). Verify server discovery, draft review, validation,
authorized execution and inspection. Exercise client discovery and explicit tool binding, including
schema errors, denied permissions and resource limits. Reuse runtime services.

### E2 — Evidence-Based Routing **[LATER]**

**Delivers:** REQ-OPT-06..07 and REQ-OPT-10..11. Verify policy comparisons, capped fallback and rollback against frozen cases.

**Objective:** recommend the cheapest model that meets quality and latency criteria without replacing production configuration automatically.

**Deliverables:**

- persistent, comparable scorecards by Worker/model/dataset;
- objective fallback based on contract, availability, and measured limits;
- versioned model-change proposal with approval and rollback;
- visual explanation of the reason: cases, interval, cost, latency, failures, and limitations;
- watchers and evaluation jobs only if weekly use justifies continuous operation;
- comparative report with fallback and best-case bounds, cost-quality frontier and separate selection and report folds (REQ-OPT-10);
- cascade escalation on a declared deterministic check, with an escalation ledger (REQ-OPT-11).

**Scope addition (2026-12-21):** the owner approved REQ-OPT-10..11 for E2. They do not change the milestone order.

**Rule:** structural cascade, semantic correctness, and availability are different signals; no model-provided confidence field is treated as a calibrated probability.

### E5 — Extensibility & Custom Nodes **[FUTURE, usage-conditioned]**

**Delivers:** REQ-OPT-08. Verify registration, discovery and permission denial using a real local extension.

**Future deliverables:** idiomatic public API; locally compiled/registered nodes; schemas and permissions; isolated tests; contribution documentation; UI discovery where semantics are compatible.

**Architecture rule:** Tool Registry, Worker Registry, Workflow Registry, and event triggers are not merged for symmetry alone. A node API is created only after demonstrated need and an approved Type C decision.

### E6 — Compare complete workflows **[FUTURE]**

**Delivers:** [REQ-EXP-01..02](spec/workflow-experiments.md). After E5, compare two frozen
workflows on the same independently reviewed tasks. Start with one reviewer versus multiple
reviewers. Version the intended behavior and checks separately. Inspect each gain and regression
alongside end-to-end cost, latency and reliability. Verify a known regression survives aggregation
even when overall scores tie. Keep production unchanged.

### E7 — Bounded fan-out **[FUTURE]**

**Delivers:** [REQ-EXP-03](spec/workflow-experiments.md). After E6, let the engine apply a
predeclared step to a variable number of items. Verify ordered results, limits, cancellation
and restart against a sequential baseline. No recursive spawning or model-granted permissions.

### E8 — Context compaction **[FUTURE]**

**Delivers:** [REQ-EXP-04](spec/workflow-experiments.md). After E7, compare a permitted full
input, selected artifacts and a summary. Account for repeated work and lost constraints as well
as tokens saved. Keep original artifacts available under their existing access rules.

### E9 — Isolated patch evaluation **[FUTURE]**

**Delivers:** [REQ-EXP-05](spec/workflow-experiments.md). After E8, evaluate patch candidates in
disposable Git worktrees and test their combined result. Verify the original checkout survives
cancellation and an individually successful pair can fail integration. No automatic merge or push.

### E10 — Supervised repair **[FUTURE]**

**Delivers:** [REQ-EXP-06](spec/workflow-experiments.md). After E9, reproduce a failure, propose a
bounded repair and rerun independent checks. Verify rejection, exhaustion and inconclusive results.
Preserve human approval for writes. Exclude autonomous production remediation.

### E11 — Offline workflow optimization **[RESEARCH ONLY]**

**Delivers:** [REQ-EXP-07](spec/workflow-experiments.md). After E10, test whether a trace-informed
change to a workflow improves held-out outcomes after accounting for proposal cost. Publish negative
results too. A proposal cannot modify the runtime, evaluator, permissions or budgets, or promote itself.

The [backlog](PRODUCT-PLAN.md#14-implementation-backlog) and [evidence matrix](EVIDENCE-MATRIX.md#workflow-experiments)
define verification for this sequence. These milestones do not gate the earlier Issue Triage trial.

## 5. Feature and fix register

The original priorities below record the earlier proof plan. Use §4 and the [active backlog](PRODUCT-PLAN.md#14-implementation-backlog) for scheduling.

| ID | Item | Priority | Done when |
| --- | --- | --- | --- |
| DX-01 | Minimal external project consuming `sdk` | P0 | Compiles in another module and executes/validates a workflow without internal imports |
| DX-02 | Fix friction found in SDK/CLI/UI | P0 | Each fix has reproduction, test, and before/after note; no speculative redesign |
| EVAL-01 | Qwen3 1.7B/4B vs GPT-4.1 proof | P0 | Delivered in M2.14 with a reproducible, capped report |
| EVAL-02 | Compare correctness when labels exist, not only agreement | P0 | Metrics and label source are shown separately |
| DATA-01 | JSONL export with lineage and hashes | P1 | Export does not modify originals and round-trips into evaluation |
| DATA-02 | Review, deduplication, and frozen splits | P1 | Human changes create new versions and holdout does not leak |
| ROUTE-01 | Explainable selection/fallback proposal | P1 | Criteria, interval, cost, and rollback are auditable |
| TRAIN-01 | ADR + MLX-LM/LoRA/QLoRA spike | P2 | Boundary is approved before any training run |
| TRAIN-02 | One before/after experiment | P2 | Independent dataset, identified adapter, reproducible conclusion |
| SERVE-01 | Adapter identity and serving | P3 | Cache, execution, and UI distinguish base/model revision/adapter |
| EXT-01 | Evidence-based extension API | P3 | External use demonstrates need and a Type C decision is recorded |

**DX-02 progress (2026-12-09): SDK hardening.** Each problem below was reproduced with a program built on
the public SDK and a fixture provider (no keys, no spend); each fix starts from a test that failed for that
reason.

| Problem (before) | After | Test |
| --- | --- | --- |
| `Merge("summary", w, "clasify")` (a typo) built and ran, made 2 model calls, and reported **succeeded** with the step's input missing | `Build()` runs the same schema and graph checks as `wee run` and returns the unknown-node error | `sdk.TestBuildRejectsWhatWeeValidateRejects` |
| A Worker with an output schema that cannot compile failed only after its paid model call | `Build()` compiles every Worker's `outputSchema` | `sdk.TestBuildRejectsAnInvalidOutputSchema` |
| The builder could not declare inputs, so `${input:...}` worked only because nothing validated it | `.Input(domain.InputDecl)`, the YAML `inputs` entry | `sdk.TestInputDeclaresAWorkflowInput` |
| Leaving out `.Budget()` meant no cost, token or time limit and no transient retries; one 429 failed the run | `Build()` requires a Budget; `domain.Budget{}` remains the explicit "no limits" | `sdk.TestBuildRequiresABudget` |
| A tool step with an unregistered tool failed after the upstream AI step was paid for, with advice about a `wee.yaml` SDK programs do not have | `Run` names the node and tool before anything starts | `sdk.TestRunRejectsAnUnregisteredTool` |
| 3 transient retries without `Retry-After` happened within 0.4 ms; no caller set a backoff | Transient retries back off from 1 s, doubling up to 30 s (REQ-RUNTIME-03); contract retries stay immediate | `engine.TestTransientRetriesBackOffByDefault`, `engine.TestContractViolationRetriesDoNotBackOff` |
| `errors.As` could not find the node's `*diagnostic.Diagnostic` in the run error, so callers could only match strings | The node's diagnostic (kind, code, node, likely fix) is reachable through `diagnostic.From(err)` | `engine.TestNodeFailureKeepsItsDiagnostic` |
| A missing `OPENAI_API_KEY` sent a request with no key and surfaced a truncated 401 body | A fatal error naming the variable, with no request sent (both hosted providers) | `openai.TestMissingKeyFailsBeforeAnyRequest`, `anthropic.TestMissingKeyFailsBeforeAnyRequest` |
| A run paused before a mutating tool call could not be approved from Go, and `Artifact` reported only `state pending` | `PendingApprovals`, `Approve`, `Reject` on `sdk.Execution`, sharing one decision path with `wee serve`; `Artifact` names the pause; `wee serve` no longer records a decision on a run it cannot resume, which would have left an SDK run stuck | `sdk.TestApproveResumesAPausedRun`, `sdk.TestRejectEndsAPausedRun`, `sdk.TestArtifactOnAPausedRunNamesThePause`, `server.TestDecisionOnARunTheServerCannotResumeRecordsNothing` |
| `examples/sdk-pr-review` paused at `go test` and exited through `log.Fatalf` | The example opts into unattended mutations and says why | `examples.TestSDKFlagshipUnder100Lines` (87 lines) |

Breaking for SDK callers: a workflow without `.Budget()`, or with a graph `wee validate` rejects, now fails
at `Build()`. Not changed: no new dependency, no new public type besides the shared `engine.Approval`, and
YAML-only features (conditional edges, failure policies, defaults) stay YAML-only until a program needs them.

## 6. Experiment prerequisites

The order above expresses product priorities. Follow the sequential process in the
[Constitution](CONSTITUTION.md). If Builder work would delay a ready QLoRA trial, recommend that
the owner move the narrow triage proof and E3 forward and record the revised sequence first.

The technical path is a measurable Worker, reviewed E1 data, frozen splits, a baseline, approved
training boundary and feasible resource limits, then an independent comparison. A1, account login,
MCP, advanced routing, node extensions and a training UI are unnecessary for that trial.

## 7. Decision principles

- Evidence of use precedes public abstraction.
- Executions, artifacts, and reports are immutable; corrections create related versions.
- The runtime does not become a training library or inference server.
- Recommendations remain human proposals until explicit promotion exists.
- “Local” means controllable and reproducible, not necessarily free.
- Every future milestone needs deliverables, exclusions, dependencies, acceptance, and verification; an idea list is not a delivered feature.

## 8. Repository documents

- [CONSTITUTION.md](CONSTITUTION.md) remains the normative law.
- [PRODUCT-PLAN.md](PRODUCT-PLAN.md) contains the full brief: audit, architecture, decision register, scopes A/B/C, backlog, critical path, fallback, Definition of Done, and Gates 0–4.
- [EVIDENCE-MATRIX.md](EVIDENCE-MATRIX.md) details the AI engineering hypotheses and evidence.
- [spec/](spec/README.md) remains the source of testable requirements; new behavior receives a stable `REQ-*/NFR-*` before implementation.
- [PHASE-2-PLAN.md](PHASE-2-PLAN.md) stores the detailed M1/M2 history and verification commands; E1–E5 retain their original IDs.
- [ARCHITECTURE.md](ARCHITECTURE.md) describes the built system; when it diverges from code, code wins and the diagram must be corrected.
- The former private roadmap is represented publicly by this document.
