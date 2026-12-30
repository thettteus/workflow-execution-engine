# WEE — Complete Public Product, Architecture, and Execution Plan

**Version:** 1.2

**Updated:** 2026-12-21

**Status:** decision plan; product implementation starts only inside the active milestone and after required Type C approvals.

This document preserves the substantive content of the WEE evolution brief in a public, operational format. [ROADMAP.md](ROADMAP.md) remains the executive view and public priority order. This file contains the audit, architecture, decisions, backlog, critical path, evidence criteria, and gates needed to execute that direction.

## 1. Mission, vision, and boundaries

### 1.1 Mission

**Describe it. Run it. Improve it.**

WEE is an open-source, local-first platform for creating, running, observing, evaluating, and improving engineering workflows.

**Priority:** E1 (delivered) → DX1 (delivered) → A1 (delivered) → M2.17 (delivered) → M2.22 (delivered) → M2.23 (delivered) → M2.25 (active) → M2.26 (delivered) → M2.27 (active) → M2.24 → E3 → E4 → A2 → A3 → E2 → E5. See [ROADMAP.md](ROADMAP.md) for status and acceptance IDs.

**After E5** — E6 → E7 → E8 → E9 → E10 → E11 (research). The [comparison protocol](#155-comparing-workflows)
covers complete workflow variants. The current A1 scope and the first training trial remain unchanged.

The platform should support:

```text
Describe → Review → Build → Execute → Observe → Curate → Label → Evaluate
      → Train → Validate → Serve → Optimize
```

The philosophy remains:

> Workflows are software.

Authoring models propose edits. Execution models perform bounded Worker calls. Both are replaceable. The runtime owns execution, control flow, contracts, resources, security, permissions, auditability, and history.

### 1.2 What WEE must not become

- a collection of disconnected AI experiments;
- a generic agent playground;
- a collection of hardcoded workflows;
- a wrapper around a training library;
- another visual prompt builder;
- an unnecessarily complex MLOps platform.

Every new capability must contribute to a coherent developer experience and remain useful beyond the reference workflow.

### 1.3 Decision criteria

This plan optimizes for:

- delivery speed;
- architectural integrity;
- excellent developer experience;
- real product usefulness;
- reproducible experiments;
- simple maintenance;
- measured evidence instead of claims;
- the minimum necessary complexity.

Reversible decisions can be made autonomously. Type C decisions — public SDK, domain models, persistence, plugins, security, runtime, model identity, training, serving, breaking changes, and product philosophy — require explicit approval before being fixed.

The operating mode is production-line: small, verifiable, committable tasks; little repetitive scaffolding; no important architectural decision sacrificed for speed. For every proposal, ask whether it solves the real problem, whether the repository already solves it, whether it is reversible, what coupling it creates, what DX it improves or degrades, and whether the complexity is justified. Challenge a proposed solution when a simpler or safer alternative is better.

Operational decision classes:

- **Type A — reversible:** internal decomposition, test organization, small refactors, and UI component reuse; decide autonomously.
- **Type B — significant but reversible:** internal abstraction, new product surface, initial training backend, or internal representation; evaluate alternatives, record rationale, and escalate when cost or uncertainty is material.
- **Type C — strategic/difficult to reverse:** public SDK, domain models, storage, plugins, security, runtime, model identity, training boundary, licensing, breaking changes, and product philosophy; obtain approval before fixing.

A Type B/C proposal must state: Decision ID, problem, current architecture, original proposal, alternatives, trade-offs, recommendation, evidence, consequences, reversibility, and one clear owner question.

## 2. Current-state audit

### 2.1 Verified state

| Capability | Classification | Evidence | Gaps |
| --- | --- | --- | --- |
| Domain model, YAML/JSON, schemas, and validation | Implemented and verified | `core/domain`, `core/validate`, `schemas/`, `core/serialize` | New capabilities still need stable REQ/NFR IDs and schemas |
| Scheduler, parallelism, retry, cancellation, resume, and budget | Implemented and verified | `core/engine`, race-detector tests | Do not introduce autonomous loops or indefinite execution |
| Workers, Contracts, OpenAI/Anthropic/local providers | Implemented and verified | `core/model`, `core/contract`, ADR 0006 | Local models have operational cost and hardware limits |
| Filesystem/terminal/git/http tools and confinement | Implemented and verified | `core/tool/*`, threat model | Arbitrary third-party extension execution remains out of scope |
| Artifacts, event log, hash chain, cache, and replay | Implemented and verified | `core/store`, `core/eventlog`, `core/cache`, `core/replay` | E1 links reviewed examples to original runs |
| Go CLI and SDK | Implemented; external DX not fully validated | `cli/cmd`, `sdk`, CLI/SDK docs | External consumption and boilerplate/discoverability needed measurement |
| Local control plane | Implemented and verified | `core/server`, `core/settings`, M2.2 | No multi-tenancy, billing, or hosted runtime |
| UI editor, canvas, inspector, timeline, metrics, and run controls | Implemented and test-verified | `ui/src`, M2.15/M2.18/M2.19/M2.20 | Demonstration-flow clarity and proof remain active work |
| Approval checkpoints and request changes | Implemented and verified | ADR 0016/0019, `core/server`, UI | Approval must not be removed for convenience |
| Practical templates | Implemented | `examples/*`, `core/registry` | Do not expand the catalog without a use case and evaluation hypothesis |
| Model selection and local models | Implemented and verified | `core/model/providers/local.go`, ADR 0020, M2.14 proof | The 19-PR proof covers Qwen3 1.7B and 4B against GPT-4.1 |
| Counterfactual evaluation | Implemented with M2.14 PR proof | `core/eval`, `cli/cmd/eval.go`, `core/server/evals.go`, `ui/src/components/EvalRuns.tsx` | Agreement with a reference is not correctness |
| Cascade/model routing | Partially implemented | `core/engine`, `docs/spec/routing.md`, ADR 0018 | Recommendation is a proposal; no automatic promotion |
| Reviewed datasets | Delivered (E1) | `core/eval`, CLI, server and Datasets view | Review and freeze in UI, frozen evaluation and export via CLI |
| Training Studio | Absent | No training backend | Requires an approved Go/Python boundary |
| Model registry/adapter serving | Absent | Provider registry covers endpoints, not adapters | Requires reproducible model/adapter identity |
| Node registry/extensibility | Partial | `core/tool.Registry`, Worker/Workflow registries, SDK | Categorized deterministic nodes are planned for M2.17/E5; do not create a new registry without evidence |
| Branch and pull-request watchers | Implemented and verified | `core/server/watch.go`, `cli/cmd/watch.go`, self-hosting docs | Continuous use still depends on the real model proof |
| Observability | Implemented in event log/UI | `core/eventlog`, replay, metrics, and UI | Do not create parallel tracing without a measured gap |

The SDK example uses a local module replacement. The Editor supports manual authoring. Natural-language
drafts, official account sign-in and MCP remain planned. The local HTTP API and custom compatible
model connections already exist. See [architecture](ARCHITECTURE.md#planned-boundaries).

### 2.2 Baseline verification (historical M2.14 snapshot)

- `go test ./...` — passed.
- `ui/node_modules/.bin/tsc -b --noEmit` — passed.
- `ui/node_modules/.bin/vitest run` — 44 files, 317 tests passed.
- The audited branch was `m2.14-eval`.
- At that point versioned datasets, training, adapter serving and a plugin runtime were absent. E1 subsequently closed on 2026-12-20. See [verification history](ROADMAP.md#e1--reviewable-dataset-and-lineage-delivered).

### 2.3 Required audit scope

Gate 0 must inspect, before implementation: `AGENTS.md`, `README.md`, `VISION.md`, `CONSTITUTION.md`, `ROADMAP.md`, `PHASE-2-PLAN.md`, all specs, ADRs, task documents, relevant source and tests, public APIs, schemas, the Go SDK, CLI, React/TypeScript UI, providers, event/artifact storage, evaluation, routing, and local-model integration. It must also record the current branch, recent commits, recently merged pull requests when available, active feature branches, and uncommitted changes. Classify each capability as implemented and verified; implemented but insufficient; partial; planned; or absent.

## 3. Reference vertical slice: GitHub Issue Triage

The first complete experiment should solve one narrow, real, measurable problem: classify public issues from open-source repositories.

### 3.1 Workflow

1. Fetch a real public GitHub issue.
2. Extract and normalize its title and description.
3. Classify it with a Worker.
4. Validate the structured output with the Contract.
5. Allow human confirmation or correction.
6. Produce an auditable classification result.

Initial classes:

- Bug;
- Feature request;
- Documentation;
- Other/uncertain.

The experiment should compare forced classification with confidence/quality-based abstention when justified. Do not force every input into a known class without measuring the cost of error.

### 3.2 Data and methodology

- Use real historical issues from public repositories.
- Prefer repositories with consistent labels, without treating labels as infallible ground truth.
- Allow annotation review and correction.
- Prevent label leakage: exclude labels, future discussion, resolution, later commits, and information unavailable at prediction time.
- Detect duplicates and related issues.
- Separate train, validation, and test; evaluate chronological and repository-level splits when possible.
- Respect licenses, API limits, privacy, and data-use rules.
- Keep all GitHub operations read-only initially.

The hypothesis is that a small open-weight model specialized with LoRA/QLoRA may perform this bounded task with acceptable quality and lower operational cost than a frontier model. This is a hypothesis, not an assumed result. A failed experiment is valid when it is reproducible and explains its limitations.

## 4. Proposed architecture

### 4.1 Existing components and evolution

```text
Editor
      │
      ▼
Local Control Plane (HTTP/WebSocket, settings, jobs, persistence)
      │
      ▼
Workflow Runtime ← CLI / SDK (in process)
  ├─ graph scheduler, retry, cancellation, resume, budget
  ├─ Worker executor → Provider abstraction
  ├─ Tool executor   → Tool registry and permissions
  ├─ Contracts/context policies
  ├─ cache and replay
  └─ approval checkpoints
      │
      ├─ Event log + hash chain
      ├─ Content-addressed artifact store
      ├─ Evaluation reports
      └─ Dataset manifests and lineage (E1)
```

The runtime remains the execution authority. Evaluation reuses the Worker, reconstructed inputs, and existing artifacts; it does not create a second executor. D-04 proposes a controlled external training process. Serving is a provider/model-identity boundary, not a scheduler responsibility.

### 4.2 Execution and data lifecycle

```text
Workflow definition
  → frozen snapshot + content hashes
  → execution events/artifacts
  → recorded Worker invocations
  → evaluation rows/counterfactual outputs
  → reviewed dataset version
  → training observation + adapter artifact
  → independent evaluation
  → explicit model proposal/promotion
```

History is never rewritten. Human corrections, labels, and datasets are new artifacts/versions that reference the original execution.

### 4.3 Nodes and extensibility

First investigate whether the Tool Registry, Worker Registry, Workflow Registry, or SDK already provides a sufficient foundation. Do not create another registry merely for symmetry.

Possible categories, only when required by the vertical slice:

- GitHub: Branch Observer, PR Fetcher, Issue Fetcher, List Issues;
- filesystem;
- HTTP;
- terminal;
- data transformations;
- AI;
- human review;
- control flow;
- databases only in explicit future scope.

Each compatible extension should declare:

- stable identity and version;
- category and description;
- input, output, and configuration schemas;
- required connections;
- permissions and mutation behavior;
- timeout, cancellation, and error semantics;
- observability metadata;
- documentation and tests.

Triggers/observers should not be forced into the same registry as execution nodes: observing a branch is semantically different from fetching an issue during execution.

The first categorized deterministic-node hierarchy is intentionally deferred out of M2.14. M2.17 defines
the routing-ready templates that exercise the first real categories; E5 then turns the proven shapes into
the public local registration and discovery API. The initial target shape is:

```text
GitHub
├── Branch Observer       (trigger/control-plane surface)
├── PR Fetcher            (deterministic execution node)
├── Issue Fetcher         (deterministic execution node)
└── List Issues           (deterministic execution node)
```

Branch Observer remains a watcher rather than an execution node unless a real workflow requires it inside
the graph. This distinction is a requirement: triggers and execution nodes must keep separate permissions,
lifecycle, retry, and observability semantics.

Extensibility order:

1. Compiled Go APIs registered locally.
2. External executable integrations if a real case justifies them.
3. Dynamic plugins only after a Type C decision on security, portability, and lifecycle.
4. Never assume arbitrary Go code can be safely loaded at runtime.

### 4.4 SDK and parity

The SDK should be idiomatic Go, with autocomplete, discoverable categories, low boilerplate, typed inputs/outputs where practical, composition, predictable defaults, clear errors, explicit permissions, easy testing, and runnable examples.

The conceptual API might resemble:

```go
nodes.GitHub.FetchIssue(...)
nodes.GitHub.ListIssues(...)
nodes.AI.Classify(...)
nodes.Human.Review(...)
```

These names are not an accepted decision. First compare packages, namespaces, builders, constructors, and generated bindings.

CLI, Editor, SDK, API and MCP must share one canonical execution model. Do not duplicate schemas, validation, configuration semantics, or business logic. A workflow created through the SDK must be inspectable in the UI and executable by the runtime.

### 4.4.1 Release and integration checks

Use the [existing fixture](../examples/sdk-external/README.md) as a regression case. For DX1,
publish a versioned Go module and run the documented example from a clean directory with no
workspace override. Capture time to first typed result, setup failures, supported Go version and
the exact install command. Verify the guide with an external developer. Include a compatibility
note, a small reproducible demo and instructions for reporting a problem or contributing a test.

| Planned capability | Acceptance evidence |
| --- | --- |
| [A1 Builder](spec/authoring.md) | Compare a hand-written graph with an accepted draft. Revise one Worker and show that unrelated nodes, permissions and model choices remain unchanged. |
| [A2 accounts and API](spec/accounts.md) | Document supported methods per provider and test denied access. Run the same authorized example through the API and compare outputs, approvals and trace fields with local execution. |
| [A3 MCP](spec/mcp.md) | Demonstrate discovery and authorized execution from a client, then use a configured external tool from WEE. Verify a read-only client cannot start a run. |

### 4.5 Observability

Evolve the event log, execution inspection, and artifacts; do not create parallel tracing without evidence.

The system should expose:

- workflow and Worker traces;
- individual model attempts;
- resolved inputs and context;
- outputs;
- model and adapter identity;
- input/output tokens;
- cost and latency;
- Contract validation;
- retries and escalations;
- errors and cache behavior;
- human feedback.

The product must answer with facts, separating them from inferred explanations:

- what happened;
- why the runtime made a decision;
- which model produced the result;
- what information it received;
- what it cost;
- whether it passed the criterion;
- what should improve.

## 5. Dataset Studio

The first version turns real executions into versioned datasets for evaluation and supervised training.

E1 delivered the recorded-run path below. General structured imports remain deferred.

- collect examples from recorded executions;
- inspect inputs and outputs;
- correct responses;
- approve/reject examples;
- define expected labels;
- record provenance;
- detect duplicates;
- version datasets;
- freeze splits;
- export training-compatible JSONL;
- preserve lineage to the originating execution.

Supervised fine-tuning is the first priority. Preference datasets may have a conceptual representation, but DPO remains out of scope until necessary. Train, validation, and test remain distinct. Do not introduce an external database until logs, artifacts, and local manifests are proven insufficient.

## 6. Evaluation and Experiment Lab

Extend `core/eval`; do not replace it.

The distinction between agreement with a reference and independently measured correctness is mandatory.

An experiment must record:

- hypothesis;
- frozen dataset/split;
- Worker and Contract;
- models, providers, revisions, and quantization;
- adapter, if any;
- generation parameters;
- evaluation criteria;
- per-example results;
- failures and inspection cases;
- history and reproducible report;
- conclusion and limitations.

Initial Issue Triage metrics:

- accuracy;
- macro F1;
- precision and recall by class;
- confusion matrix;
- Contract pass rate;
- latency;
- tokens;
- cost;
- sample size and uncertainty intervals where applicable.

For classification, prefer deterministic comparison against reviewed labels. Model-based judging enters only when the problem cannot be evaluated with deterministic criteria.

Compare on the same holdout:

1. frontier reference model;
2. original small open-weight model;
3. small model with a LoRA/QLoRA adapter.

Do not use the holdout to choose hyperparameters. Record model revision, quantization, generation parameters, and adapter identity.

### 6.1 Offline decision models

**M2.17 · [REQ-OPT-09](spec/optimization.md#req-opt-09--offline-decision-model-baseline).**
How often can a small local model classify an issue within a fixed error budget? Start with
[Kev-0.8B](https://github.com/jaredpalmer/kev), a pretrained Jev-style decision model.
Run it separately from the engine. Record checkpoint revision, backend, precision, hardware,
context limit, question wording and ordered choices with the E1 dataset digest.

1. Give both candidates the same opening title, body and class definitions. Ask Kev one
   multiple-choice question. Map its four choices to the existing triage contract. Score
   the generative answer with the same labels. Record input overflows and invalid answers.
2. Report full-coverage predictions where available, then simulate deferral to a reviewer.
   “Other/uncertain” is a real label. Deferral means the system declines to assign any label.
   Preserve the original prediction so the reviewer can audit which errors the rule caught.
3. Set an error budget and minimum coverage before inspecting results. Use validation to
   choose a probability threshold. Follow the [scorecard](EVIDENCE-MATRIX.md#decision-model-scorecard).
   Validation estimates guide selection. They cannot establish deployment performance.
4. If feasible, freeze the candidate and rule before the E3 test run and report them separately
   on the same held-out issues. The paired base versus adapter comparison isolates the effect
   of QLoRA. A comparison across model families answers which configuration suits the task.

A future Decision step could expose binary, choice and rating questions across providers.
Any runtime proposal needs a separate scope decision covering contracts, model identity and
fallback. E2 owns routing policy. Model output cannot grant permissions or bypass approvals.

## 7. Training Studio

This is optional future scope. E3 only needs the [bounded experiment](#151-first-complete-experiment).

The future capability is to train locally through the product without requiring the developer to operate a separate training terminal manually.

For a classification task, start the proposed studio with a comparison of the current prompt,
a pretrained decision model and the reviewed examples each gets wrong. Show how many cases
would still need a person at the chosen error budget. If the existing model meets the target,
let the developer keep it. Fine-tuning a decision model would require a separate experiment
and backend review after the pretrained baseline.

Initial planned surface:

- discover compatible open-weight models;
- select a base model;
- select a versioned dataset;
- choose LoRA or QLoRA;
- configure hyperparameters;
- start training;
- monitor progress;
- inspect training/validation loss;
- cancel;
- inspect logs and failures;
- register an adapter;
- serve the adapter;
- run post-training evaluation.

### 7.1 Initial backend

Investigate MLX-LM as the first backend, focusing on Apple Silicon M5, 16 GB unified memory, and 512 GB storage. Start with a small model and a bounded experiment. Verify real memory requirements and supported configurations. Do not implement training algorithms from scratch.

### 7.2 Security boundary

Go remains the runtime/control plane. Training should be a controlled local Python/MLX process or service.

Before implementation, decide:

- Docker-to-host and installation;
- hardware detection;
- process ownership and lifecycle;
- cancellation;
- resource limits;
- crash recovery;
- logs and artifacts;
- security;
- filesystem access;
- control-plane communication.

Do not introduce an unrestricted host execution service. The abstraction should allow future training backends without requiring them now.

## 8. Model registry, serving, and identity

E4 needs a pinned identity and a working serving connection. Defer a separate registry until repeated
experiments demonstrate a need. The following fields describe potential future registry entries:

- base models;
- revisions;
- providers;
- endpoints;
- quantization;
- adapters;
- compatibility;
- dataset lineage;
- training configuration;
- evaluation results;
- serving status.

A configuration identity must be precise enough for reproduction and must affect cache identity. Initially, one model configuration may support one adapter. Do not require dynamic composition.

Serving remains separate from workflow orchestration. The runtime does not become an inference implementation.

## 9. Routing and cascade

Audit existing behavior before expanding it:

- does cascade trigger only on Contract violations or also on semantic error?
- do structurally valid but incorrect responses escape?
- do run-level overrides disable cascade?
- does the UI communicate the behavior?
- are escalation events inspectable?

Distinguish:

- static model selection;
- Contract-based cascade;
- provider-availability fallback;
- evaluation-based recommendation;
- confidence-based escalation;
- learned per-invocation routing.

Initial objective: recommend the cheapest configuration that satisfies quality, cost, and latency based on evaluation. The recommendation does not change Workers automatically. Promotion is explicit, versioned, reversible, and auditable.

Do not treat model-declared confidence as a calibrated probability. Learned routing waits until a trustworthy dataset exists.

## 10. UI and UX

Preserve the existing design system and avoid a navigation section for every technical concept.

Investigate a Worker-centered experience potentially bringing together:

- configuration;
- executions;
- traces;
- datasets;
- evaluations;
- training;
- model recommendations.

Complexity must be progressive:

- beginners can run a workflow without understanding every concept;
- advanced developers can inspect relevant details;
- the UI explains behavior without misleading simplification.

Do not create a parallel application. Reuse the existing shell, canvas, inspector, reports, and dialogs.

## 11. Inference engineering

Prioritize only what affects the reference experiment:

- context management;
- token/output limits;
- exact caching;
- parallel execution;
- model loading;
- cold-start latency;
- serving resource consumption;
- quantization;
- throughput;
- latency measurement.

Do not add advanced optimization without a measured bottleneck. For local models, distinguish zero API charges from CPU/GPU, memory, storage, and operational cost.

## 12. Decision register

Accepted decisions remain in existing ADRs. The decisions below are proposals or gates; they must not be fixed silently.

| ID | Class | Problem | Alternatives | Recommendation | Status |
| --- | --- | --- | --- | --- | --- |
| D-01 | Type C | How should extensions be published? | compiled Go; external executable; dynamic plugin | start with local compiled registration; reassess external execution later | Proposed |
| D-02 | Type C | One node registry? | unify everything; keep Tool/Worker/Workflow separate; light facade | do not unify execution nodes and triggers without real need | Proposed |
| D-03 | Type C | Dataset persistence | local JSONL/manifests/artifacts; SQLite; external service | reuse local workspace initially | Accepted — [ADR 0023](adr/0023-local-dataset-storage.md) |
| D-04 | Type C | Training boundary | Go calls local Python; local daemon; Docker-to-host | controlled external process with explicit lifecycle and limits | Pending |
| D-05 | Type C | Adapter identity | model string; rich registry; composed artifact hash | composed, versioned identity before serving | Pending |
| D-06 | Type B | Routing metric | agreement; labels; LLM judge; combination | deterministic correctness where possible, agreement separately | Recommended |
| D-07 | Type B | Confidence | model field; calibration; abstention | do not treat textual confidence as probability; measure abstention | Recommended |
| D-08 | Type C | Hosted runtime | now; later; never | after local product/quality gates | Accepted as deferred |
| D-09 | Type B | Observability | existing event log; parallel OpenTelemetry | evolve event log/replay first | Recommended |
| D-10 | Type C | SDK API | packages; namespaces; builders; generated API | external spike before fixing a new API | Pending |
| D-11 | Type C | Initial training | MLX-LM; another backend; no training | bounded MLX-LM spike conditioned on dataset | Pending |
| D-12 | Type C | Promotion | automatic; human proposal; manual without history | versioned proposal with approval and rollback | Recommended |
| D-13 | Type C | Authoring review | full bundle or incremental patch | compare canonical diffs and reject stale versions before saving | Full bundle; WEE computes the diff ([ADR 0024](adr/0024-ai-authoring-boundary.md)) |
| D-14 | Type C | Official account access | provider-approved flow or keep existing connections only | verify eligibility, scopes, token storage and revocation per provider | Pending |
| D-15 | Type C | API compatibility | document existing routes or version a supported subset | prove parity and define authorization before exposing new operations | Pending |
| D-16 | Type C | MCP trust boundary | local transport or authorized remote transport | assess caller identity, tool isolation, schema drift and resource limits before selecting a transport | Pending |

For every new decision, record: ID, problem, current architecture, proposal, alternatives, complexity/DX/performance/security trade-offs, recommendation, evidence, consequences, reversibility, and one objective owner question.

## 13. Scopes

### Scope A — Minimum demonstrable vertical slice

The shortest path to demonstrating the lifecycle:

- real GitHub issues;
- minimal reusable GitHub nodes;
- excellent SDK example;
- narrow classification Worker;
- trace inspection;
- human annotations;
- versioned dataset;
- baseline evaluation;
- one real local adapter-training experiment;
- adapter-backed inference;
- before/after evaluation;
- documented findings.

Prefer a thin, complete implementation over several incomplete surfaces. Reuse existing functionality.

### Scope B — Possible follow-up surfaces

Evaluate these additions against observed use after the proof. DX1 already covers basic contribution guidance.

- categorized node discovery;
- custom node registration;
- contribution documentation;
- Dataset Studio;
- Experiment Lab;
- Training Studio;
- Model Registry;
- serving integration;
- model recommendations;
- improved observability;
- consistent SDK, CLI, and UI behavior.

### Scope C — Advanced roadmap

Plan without implementing now:

- DPO;
- learned routing;
- advanced confidence calibration;
- risk-coverage analysis;
- shadow evaluation/deployment;
- additional training backends;
- distributed training;
- dynamic adapter serving;
- advanced inference optimization;
- databases;
- additional node categories.

## 14. Implementation backlog

Estimates are sizing ranges for planning, not calendar commitments. Each task must end in a logical commit, test, and proportional documentation.

| ID | Milestone | Priority | Deliverable | Dependencies | Components | Acceptance/verification | Size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E0.1 | M2.14 | P0 | [x] External SDK consumer | current SDK | `examples/sdk-external`, `sdk`, docs | `go test ./...` and `go run .` in independent module; fixture provider, no credentials | S |
| E0.2 | M2.14 | P0 | [x] Observed DX fixes | E0.1 | SDK/CLI/UI | external SDK setup documented; annotation saved state, export, and in-app Dataset verified | S/M |
| E0.3 | M2.14 | P0 | [x] Qwen3 1.7B/4B vs GPT-4.1 proof | E0.1 | `core/eval`, examples, proof | same input/Contract/context; US$0.50 cap; saved report | M |
| E0.4 | M2.14 | P0 | [x] Reproducible report | E0.3 | CLI/UI/docs | reproducible commands; cases, parameters, metrics, disagreements, and limits visible | S |
| E1.1 | E1 | P1 | [x] Dataset schema/manifest | E0.3 | `schemas`, `core/store`, spec | JSONL row IDs, hashes, provenance, and split are validated and stable; manifests are stored as local files (ADR 0023) | M |
| E1.2 | M2.14 | P1 | [x] `wee dataset export` (routing JSONL) | E0.3 | `core/eval`, CLI | exports JSONL without changing originals; clear invalid-source errors | M |
| E1.3 | E1 | P1 | [x] Human review/versioning | E1.1 | server/UI, artifacts | approve/reject/correct creates a version linked to execution | M |
| E1.4 | E1 | P1 | [x] Deduplication and split freeze | E1.2 | dataset package | deterministic duplicates; train/validation/test without leakage; split tests | M |
| E1.5 | E1 | P1 | [x] Dataset UI/provenance | E1.3 | UI/server | input/output/label/source/model inspectable without default raw JSON | M |
| DX1.1 | DX1 | P0 | REQ-SDK-10..12 | E0.1 | SDK, guides, releases | timed clean module install, typed output, diagnostics, parity and release checklist | M |
| A1.1 | A1 | P0 | REQ-AUTHOR-01..05 | D-13, existing providers | Editor, validation, SDK | review valid and invalid drafts, verify no execution or grants | M |
| M2.17.1 | M2.17 | P0 | REQ-OPT-01..02 | E1 | GitHub, Worker, eval | reproduce labeled baseline with leakage checks | M |
| M2.17.2 | M2.17 | P0 | REQ-ROUTE-16..17 | REQ-ROUTE-12 | watchers, catalog | restart dedupe and template label checks | M |
| M2.17.3 | M2.17 | P0 | REQ-OPT-09 | M2.17.1 | offline validation | Kev-0.8B scorecard or documented feasibility limit, sealed test split | S |
| M2.22.1 | M2.22 | P0 | [x] A failure and its fix, beside the step (REQ-UI-65..69) | M2.18 | UI | a failed run resumes or asks AI from the card, settings and run page | M |
| M2.22.2 | M2.22 | P0 | [x] Limits that keep what was paid for (REQ-BUDGET-05..06) | ADR 0031 | engine, server, CLI, UI | a cut answer is finished once; a stopped run goes on with a higher limit and pays for no step twice | M |
| M2.22.3 | M2.22 | P0 | [x] A step seen while it writes (REQ-RUNTIME-12) | A1 streaming | engine, server, UI | same record with and without a reader | S |
| M2.22.4 | M2.22 | P0 | [x] Commands without credentials (REQ-TOOL-10) | none | tools, `wee.yaml` | a command and a Git hook print their environment | S |
| M2.23.1 | M2.23 | P0 | The assistant reads files, diffs and past runs | ADR 0032 | authoring, server, UI | reads only, up to a limit, each read shown; a text that asks for more gets nothing | M |
| M2.23.2 | M2.23 | P1 | Long conversations keep their decisions | M2.23.1 | authoring, UI | a request after many others still follows the first ones | M |
| M2.23.3 | M2.23 | P0 | [x] Fewer tokens for the same request (REQ-BUDGET-07) | M2.23.1 | prompts, model clients, cost, UI | a repeated prompt is marked where the next call repeats it; cached tokens count and cost right | S |
| M2.23.4 | M2.23 | P0 | [x] History in the project | ADR on history and memory | server, UI | two windows keep both conversations; one is found by its words | M |
| M2.23.5 | M2.23 | P1 | [x] Moving inside a conversation | M2.23.4 | UI | go between requests, to the draft and to what an answer names, also by keyboard | M |
| M2.23.6 | M2.23 | P1 | [x] What each request carries | M2.23.1 | authoring, UI | its size is shown; a second question does not open the same file again | M |
| M2.23.7 | M2.23 | P1 | [x] Memory of the project | ADR on history and memory | server, authoring, UI | nothing is remembered that the person did not keep | M |
| M2.23.8 | M2.23 | P0 | [x] More of an agent | ADR 0032 changed | authoring, server, UI | it searches, asks and plans; no test starts without the person | L |
| M2.23.9 | M2.23 | P0 | [x] Going back to a version, and why each was saved (REQ-CTRL-12, REQ-UI-54) | M2.23.4 | server, UI | any version comes back as a new one; none is lost | M |
| M2.23.10 | M2.23 | P0 | [x] A draft on the canvas (REQ-UI-70) | M2.23.1 | UI | what is new, changed and removed is seen before saving | M |
| M2.23.11 | M2.23 | P1 | [x] Requests while it works, and about one part (REQ-AUTHOR-18..19) | M2.23.1 | UI | a request waits, changes, goes or cuts in; a part is changed alone | M |
| M2.23.12 | M2.23 | P1 | [x] What was checked and what was not, and less on screen while it works (REQ-AUTHOR-16, 17, 19) | M2.23.8 | UI | a result stands beside its criteria | S |
| M2.25.1 | M2.25 | P0 | Choose where it runs | none | docs/spec | the image runs in each candidate, and the address is private | S |
| M2.25.2 | M2.25 | P0 | Recorded demo without credentials (REQ-UI-27, was UX1.1) | replay, catalog | UI, server, examples | plays to completion on a fresh workspace, log verifies, no outbound request | M |
| M2.25.3 | M2.25 | P0 | Environment with an example project | M2.25.1 | configuration, examples, README | from the link to a finished run without a key; nothing is published | M |
| M2.26.1 | M2.26 | P0 | [x] An AI step reads the inputs it names (REQ-INPUT-06) | ADR 0034 | engine, schema, UI | nothing that is not named reaches the model; a dataset can open the text | M |
| M2.26.2 | M2.26 | P0 | [x] Four complete workflows | M2.26.1 | examples, gallery, search tool | each runs from its example, and says what a small model does with it | L |
| M2.26.3 | M2.26 | P1 | [x] README with the ways of working and pictures of the app | M2.26.2 | README, docs/images | a person sees what WEE does before installing it | S |
| M2.27.1 | M2.27 | P0 | [x] New questions and their answers, in the repository | ADR 0035 | examples | written before the code, on documents no earlier test used | S |
| M2.27.2 | M2.27 | P0 | [x] Search by words and meaning, with the saved numbers | M2.27.1 | filesystem tool, model client | only changed passages go to the model; without it, the same result as today | M |
| M2.27.3 | M2.27 | P0 | A reranker puts the passages in order | M2.27.2 | filesystem tool | the numbers of the acceptance are reached | S |
| M2.27.5 | M2.27 | P0 | [x] Ask Your Docs chooses sections from the contents, and reads on once more | M2.27.1 | filesystem tool, step form, Ask Your Docs | a second try never reads a passage again | M |
| M2.27.6 | M2.27 | P0 | [x] Every model chosen in Run or named in the step, none in a template (REQ-MODEL-09, REQ-UI-72) | ADR 0036 | schema, engine, CLI, UI, examples | a run without a model does not start; no name of a model in the code or in a template, but where it is the subject | L |
| M2.27.7 | M2.27 | P0 | [x] The record says how a search went (REQ-TOOL-17, REQ-TOOL-18, REQ-UI-73) | M2.27.6 | tools, UI | a wrong answer shows if its passage was given | S |
| M2.27.4 | M2.27 | P1 | Guide for one server with the three models | M2.27.3 | docs, Ask Your Docs | a person follows it to a first answer; the memory used is written | S |
| M2.24.1 | M2.24 | P0 | Isolation ADR | none | docs/adr | the owner approves what is closed by default on macOS and Linux | S |
| M2.24.2 | M2.24 | P0 | Terminal commands isolated by the system | M2.24.1 | terminal tool, `wee.yaml`, UI | a command fails to write outside, read a private folder and open a connection, on both systems | L |
| M2.24.3 | M2.24 | P0 | HTTP checks each redirect and internal addresses | M2.24.1 | HTTP tool, `wee.yaml` | a redirect to a host that is not allowed and an internal address both fail before the request | M |
| E3.1 | E3 | P0 | Training-boundary ADR | E1.4, D-04/11 | docs/adr | owner approves process, security, lifecycle, limits, filesystem | S |
| E3.2 | E3 | P0 | MLX-LM/LoRA/QLoRA spike | E3.1 | external process, control plane | hardware/memory/installation/cancellation measured | M |
| E3.3 | E3 | P0 | One controlled trial | E3.2, reviewed triage baseline | bounded local process | start/progress/cancel/log/failure/recovery without unrestricted host shell | L |
| E3.4 | E3 | P0 | Before/after evaluation | E3.3 | eval, dataset | independent holdout; adapter/model revision recorded; honest conclusion | M |
| E4.1 | E4 | P1 | Model/adapter identity | E3.4 | domain/schema/cache | identity affects pinning, snapshot, and cache key | M |
| E4.2 | E4 | P1 | Local serving | E4.1 | providers/server/docs | health/lifecycle and adapter execution are reproducible | L |
| E4.3 | E4 | P1 | Promotion/rollback | E4.2 | registry/UI/events | explicit, versioned, auditable, reversible promotion | M |
| A2.1 | A2 | P1 | REQ-ACCOUNT-01..04 | D-14/15 | providers, server, docs | eligible and denied paths, credential lifecycle and API parity | M |
| A3.1 | A3 | P1 | REQ-MCP-01..05 | D-16, shared runtime | server and tool interfaces | two-role round trip, denied execution and bounded tools | M |
| E2.1 | E2 | P2 | Persistent scorecards | E0.4 | eval reports/store | report identifies Worker, dataset, candidate, reference, and version | S/M |
| E2.2 | E2 | P2 | Recommendation proposal | E2.1 | routing/core/UI | selects only a candidate meeting thresholds; applies nothing | M |
| E2.3 | E2 | P2 | Objective fallback | E2.2 | engine/provider | separates Contract, availability, and correctness; events explain fallback | M |
| E2.4 | E2 | P2 | Watch/evaluation jobs | E2.1 | server/watch | only if weekly use justifies it; restart/cap tested | M |
| UX1.2 | Unscheduled | P2 | Action-driven tour (REQ-UI-26) | M2.25.2 | UI | template to result from the tour alone, keyboard only, both themes | M |
| UX1.3 | Unscheduled | P2 | Test one step from its settings, with typed values or a chosen run (REQ-UI-43); testing from the assistant came with M2.23.8 | ADR 0022 accepted | engine, server, UI | excluded from metrics and datasets; refuses without a source | M |
| UX1.4 | Unscheduled | P3 | Tool listing with schemas (REQ-CTRL-09) | none | server | matches the schemas the engine enforces; no secrets | S |
| E5.1 | E5 | P3 | SDK API review | E0.1 | SDK/docs | compare packages/namespaces/builders using real examples | S |
| E5.2 | E5 | P3 | Local node registration | E5.1 | SDK/registry/schemas | custom node testable, documented, and permissioned | M |
| E5.3 | E5 | P3 | Contribution workflow | E5.2 | CONTRIBUTING/docs | schema, security, testing, docs, and example checklist | S |
| E5.4 | E5 | P3 | UI discovery | E5.2 | UI/server | only compatible registered nodes appear with honest metadata | M |
| E6.1 | E6 | P3 | REQ-EXP-01 | E5 | eval, dataset | version intent and independent checks, invalidate comparisons on changed checks | M |
| E6.2 | E6 | P3 | REQ-EXP-02 | E6.1 | eval, reports | compare paired cases, reconcile totals, link runs and expose failures | L |
| E7.1 | E7 | P3 | REQ-EXP-03 | E6 | scheduler, events | cap work per list and run, test cancellation and restart | L |
| E8.1 | E8 | P3 | REQ-EXP-04 | E7 | context policy, artifacts | verify provenance, permissions and measured compaction cost | L |
| E9.1 | E9 | P3 | REQ-EXP-05 | E8 | Git tool, sandbox | test individual and combined changes, cancellation and cleanup | L |
| E10.1 | E10 | P3 | REQ-EXP-06 | E9 | approvals, evaluation | demonstrate a reproduced failure, a correction and an inconclusive retry | L |
| E11.1 | E11 | P3 | REQ-EXP-07 | E10 | offline experiment | report a paired holdout and proposal cost without applying the change | M |

Priority bands apply to open work. Follow §1.1 within a band. E3.1–4 verify REQ-OPT-03..04,
E4.1–3 verify REQ-OPT-05, E2.1–3 verify REQ-OPT-06..07 and E5.1–4 verify REQ-OPT-08.
E2.4 remains conditional on usage and requires a scoped spec before implementation.

Any task adding normative behavior must first update the spec with stable REQ/NFR IDs and connect acceptance to tests.

**E0.1 verified on 2026-12-09:** `go test ./...` and `go run .` passed in `examples/sdk-external`. The consumer uses only public APIs, runs the real runtime, and persists the event log in a temporary workspace. The first E0.2 friction recorded is that an external consumer needs its own `go.sum` even when the WEE module is connected with a local `replace`; this is documentation/tooling, not a new runtime abstraction.

**E0.2–E0.4 closed on 2026-12-09:** the proof exposed stale labeled exports and a manual download/import
step. The download now renders current annotations and **Open dataset** loads the same evidence directly.
Server regression tests cover a fresh save and an older export. The Chrome walkthrough verified the
19-case report, recorded run links, and the stopped evaluation. See the [M2.14 proof](PHASE-2-PLAN.md#m214--model-routing--evaluation).

### 14.1 Delivery contract for every task

Before the commit, each task must record: affected public documentation; verification command; required architectural decision; known risk; and parallelization opportunity. Sizing is an initial range to avoid vague epics — S is approximately 2–4 hours, M is 4–12 hours, L is 1–3 days — and must be recalibrated after the first real implementation. It is not a deadline commitment.

| Milestone | Main risk | Concepts demonstrated |
| --- | --- | --- |
| M2.14 / E0 | cost, unavailable models, or agreement confused with correctness | counterfactual evaluation, metrics, reproducibility, model selection |
| E1 | leakage, inconsistent labels, or prematurely complex storage | curation, labeling, lineage, split discipline |
| E2 | small-sample recommendation or misleading semantic fallback | routing, thresholds, uncertainty, auditability |
| E3 | memory/hardware, Python dependencies, and crash recovery | SFT, LoRA, QLoRA, training operations |
| E4 | incomplete identity and irreproducible adapter | model registry, serving, promotion, cache identity |
| E5 | overdesigned public API or unsafe plugin | SDK design, extension boundary, permissions |

Parallelization remains conditioned on the dependencies in each row: E0 can prepare the SDK, cases, and UI in parallel; E1 depends on data observed in E0; E3 depends on a frozen dataset and ADR; E4 depends on a real adapter; E5 depends on external use.

## 15. Critical path

### 15.1 First complete experiment

1. Run one read-only Issue Triage Worker on real issues using existing tools. Record opening text,
   source identifiers and collection order. Keep labels and later events out of the prompt.
2. Review against independent human decisions. Use E1 to correct, deduplicate and freeze a version.
   Inspect related issues across groups. Check actual issue dates separately because E1 groups
   recorded executions. Stop if coverage, rights, class support or split independence are inadequate.
3. Run the [offline comparison](#61-offline-decision-models) on validation and measure the untuned small quantized model. Record the quality floor, latency and
   memory ceilings, spend cap and decision rule before training. Keep the test set sealed.
4. After D-04 and D-11 approval, export only train rows for fitting. Run a bounded QLoRA trial
   with MLX-LM or document why another backend is required. Use validation for model selection.
   Record backend version, model revision, quantization, seed, commands, parameters, logs and hashes.
5. Lock both configurations and evaluate base and adapter on identical independent test inputs.
   Report [classification metrics](EVIDENCE-MATRIX.md#minimum-issue-triage-metrics), uncertainty,
   latency, cost per case, training time, peak memory and disk usage. Publish reproducible findings
   even for ties, regressions or resource failures. Never tune against the reported test set.
6. Only if viable, proceed to E4 serving, explicit promotion and tested rollback under D-05/12.

If A1 delays a feasible trial, bring the narrow reference workflow and E3 forward through an
owner-approved roadmap change. The experiment needs neither OAuth nor MCP, learned routing,
extensions, a complex registry, Training Studio, distributed training or DPO.

### 15.2 Safe parallelization

Within the approved milestone, independent checks can proceed in parallel:

- external SDK;
- public-case preparation;
- evaluation UI inspection;
- proof documentation;
- local-model environment investigation.

They must not create competing architectures:

- Dataset depends on the actual evaluation shape.
- Training depends on a frozen dataset and ADR.
- Serving depends on a real adapter.
- Node registry depends on external SDK use.
- Watchers/jobs depend on evidence of continuous use.

### 15.3 Immediate reuse

Reuse:

- `core/eval` for counterfactual evaluation;
- event log and snapshots for inputs;
- artifact store for outputs;
- existing Workers/Contracts;
- provider registry and local-model connections;
- Evaluation Workspace UI;
- replay and hash chain for auditability;
- settings/control plane for persistence.

Do not create a competing evaluator, artifact store, provider registry, tracing system, or workflow engine.

### 15.4 Fallback if local training fails

The demonstration remains valid with:

1. GPT-4.1 reference vs Qwen3 1.7B/4B comparison;
2. reviewed, versioned dataset;
3. evidence-based routing recommendation;
4. diagnosis of why training failed — memory, tooling, data quality, latency, or lack of gain.

Do not claim successful specialization. The product still demonstrates evaluation, curation, auditability, and evidence-based decision-making.

### 15.5 Comparing workflows

**First question.** Does adding an independent reviewer catch regressions that one reviewer
misses, within the same spend and latency limits? E6 can use fixed graphs before E7 exists.

1. Freeze a set of historical diffs, base revisions and independently reviewed expected outcomes.
   Include safe changes that resemble known failures. Keep issue families together across splits.
   Record what must hold, what must never happen and how each case will be judged.
2. Use the same primary reviewer and context in both versions. In the candidate, add a second
   reviewer with its own instructions and a declared rule for combining findings. Keep the second
   reviewer blind to the first answer. Record both definitions and the decision rule.
3. Set limits, repeat count, cache policy and success criteria before comparing. Randomize execution
   order, keep candidates isolated and include the cost of every branch, retry and aggregation step.
   Measure wall time from dispatch to final result. Parallel step durations can overlap.
4. Inspect fixes and regressions per case. Compare false positives, missed defects, completion,
   elapsed time, tokens and spend. Include incomplete cases and uncertainty. Count repeated trials
   of the same task together when estimating uncertainty. Keep a separate representative sample
   for estimates of operating cost if the test set deliberately overrepresents defects.
5. Select on validation only. Lock candidates before the final holdout. A change to the checks
   starts a new comparison. Reuse the existing evaluator, scheduler, artifacts and audit records.
   A run with a different graph gets a new identity and cannot be presented as replay.

**Decision gates.** The [draft requirements](spec/workflow-experiments.md) define outcomes.
Before implementation, resolve runtime, serialization and permission changes under the existing
Type C process. Preserve a frozen graph for E7 by treating item executions as instances of the
declared step. For E9, worktrees share Git metadata. Use disposable repositories isolated from the
user's repository, enforce the tool sandbox and document cleanup and failure paths in the threat
model. E10 and E11 cannot alter their own acceptance criteria or authorize writes. Any experiment
in recursive self-improvement would need a separate scope decision.

## 16. Learning and evidence matrix

The detailed version is [EVIDENCE-MATRIX.md](EVIDENCE-MATRIX.md). Every concept must have a feature, experiment, evidence, success criterion, limitation, documentation, and explanation the owner can defend.

## 17. Definition of Done for the complete cycle

The expanded MVP succeeds when a new developer can:

1. install WEE;
2. discover nodes in the UI or SDK;
3. construct a real GitHub Issue Triage workflow;
4. execute it against public issues;
5. inspect the traces;
6. correct and label outputs;
7. create a versioned dataset;
8. establish a baseline;
9. train a local adapter;
10. evaluate it on unseen examples;
11. compare quality, cost, latency and resources;
12. serve the adapter if viable;
13. review a recommendation;
14. explicitly promote a qualified configuration;
15. reproduce and document the experiment.

A measurable improvement is not required to claim that the experiment ran. It is required to claim that specialization improved the model.

### 17.1 Technical demonstration objective

The material should demonstrate product thinking, architectural judgment, practical AI engineering knowledge, attention to DX, evidence-based experimentation, trade-offs, and long-term technical direction. The owner should be able to discuss experimental and planned capabilities because the investigation is documented — never because a hypothesis was presented as an implementation.

Possible workstreams are node extensibility/SDK; observability/feedback; datasets; evaluation/experimentation; training/serving; and UI/documentation. They may be parallelized only when they do not create competing registries, providers, evaluators, or architectures.

## 18. Execution gates

### Gate 0 — Repository audit

Inspect the real implementation, APIs, schemas, tests, branches, commits, docs, and uncommitted work. Reconcile state before proposing code.

### Gate 1 — Architecture decisions

Present alternatives, trade-offs, and recommendations. Obtain Type C approval. Create ADRs before fixing storage, public SDK, plugins, training boundary, model identity, serving, authoring changes, account access, API compatibility or MCP trust boundaries.

### Gate 2 — Roadmap/task approval

Approve the roadmap, dependency graph, milestones, backlog, and critical path. Do not start application implementation outside active scope.

### Gate 3 — Incremental implementation

Work by logical unit with tests, docs, commits, and explicit scope. Pause on unresolved decisions, security concerns, destructive operations, or material deviations.

### Gate 4 — Verification and evidence

Run tests, execute real experiments, and record results, failures, costs, limitations, and blockers. Never turn a hypothesis or plan into implemented status.

## 19. Brief completeness map

| Brief section | Preserved here |
| --- | --- |
| Role, mission, and principles | Section 1 |
| Repository audit | Section 2 |
| Issue Triage, data, and leakage | Section 3 |
| Node system and extensibility | Section 4.3 and E5 |
| SDK and DX | Section 4.4, E0/DX1/E5 |
| Observability | Section 4.5 |
| Dataset Studio | Section 5 and E1 |
| Evaluation Lab | Section 6 and E0/E2 |
| MLX trial and optional Training Studio | E3 and Section 7 |
| Model Registry/Serving | Section 8 and E4 |
| Routing/Cascade | Section 9 and E2 |
| UI/UX | Section 10 |
| Inference engineering | Section 11 |
| Scope A/B/C | Section 13 |
| Detailed backlog | Section 14 |
| Critical path/fallback | Section 15 |
| Evidence matrix | Section 16 and [EVIDENCE-MATRIX.md](EVIDENCE-MATRIX.md) |
| Definition of Done | Section 17 |
| Gates 0–4 | Section 18 |

## 20. Required plan deliverables

This section preserves the original brief's required deliverable split:

- **A — Current-state audit:** Section 2, with actual status, files, tests, milestone, reusable infrastructure, limitations, and proposed evolution.
- **B — Architecture proposal:** Section 4, with component boundaries, execution/data/evaluation/training/serving lifecycles, SDK, extensibility, security, persistence, versioning, and UI.
- **C — Decision register:** Section 12, with IDs, classification, problem, alternatives, trade-offs, recommendation, status, and reversibility; accepted decisions remain in ADRs.
- **D — Roadmap:** [ROADMAP.md](ROADMAP.md) and Sections 13–15, with objective, value, deliverables, dependencies, sizing, acceptance, risks, exclusions, and demonstrated concepts.
- **E — Implementation backlog:** Section 14, with task ID, milestone, priority, dependencies, components, required decision, acceptance, verification, documentation, sizing, and parallelization.
- **F — Critical path:** Section 15, with shortest path, reuse, required tasks, parallelization, blockers, deferred scope, minimum demonstration, and fallback.
- **G — Technical learning/evidence matrix:** [EVIDENCE-MATRIX.md](EVIDENCE-MATRIX.md), with concept, feature, experiment, evidence, success, limitations, documentation, and owner explanation.

