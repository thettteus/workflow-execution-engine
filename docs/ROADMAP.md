# Roadmap — Workflow Execution Engine

Two phases only.

* **Phase 1 — MVP**: everything needed for practical, trustworthy local workflows and portfolio credibility. Core open source + minimal commercial interface.
* **Phase 2 — Local-First Product**: everything needed for developers and small teams to use WEE weekly from a local or self-hosted service: usability, control, observability, robust execution, safe mutations, and packaging. Hosted operation comes later as a convenience layer over the same product.

Each Phase 1 milestone lists: deliverables, acceptance criteria, dependencies, and a `Delivers:` line naming
the requirement IDs (from [spec/](spec/README.md)) it fulfills. Phase 2 milestones are product-hardening
milestones; when they add or change normative behavior, the corresponding spec IDs must be added before
implementation. The roadmap sequences requirements, it does not restate them. Laws in
[CONSTITUTION.md](CONSTITUTION.md) bind every milestone.

Sequencing rule: **nothing in the Interface starts before the Core event/artifact model is stable** (M1.6). The UI consumes contracts, it never defines them.

---

## PHASE 1 — MVP

Goal: a stranger can `brew install workflow` (or download a single static binary), run a useful workflow
against public source in minutes, understand its result in the UI, replay it for free, and read the code
without embarrassment.

Exit criterion for the whole phase: **three practical read-only templates run end-to-end, code and analysis
outputs are legible without opening raw JSON, and every workflow that can modify a repository pauses for
explicit human approval before the first mutation.**

---

### M1.0 — Foundations & Repo Skeleton

Delivers: no spec REQs — infrastructure; installs the PRIN-04 vocabulary gate and the CI that later REQs verify against.

Deliverables:

* Bilingual monorepo: Go (`core/`, `cli/`, `sdk/` — single Go module) + TypeScript (`ui/`), plus `docs/`, `examples/`, `schemas/` (JSON Schemas as the language-neutral source of truth)
* Go tooling: `golangci-lint`, `gofmt`, `go test` with race detector; TS tooling (ui only): eslint, prettier, vitest
* CI (GitHub Actions): two independent pipelines (Go: lint + vet + test -race; UI: lint + typecheck + test); neither blocks the other
* License decision (Apache-2.0 or MIT for Core)
* ADR (Architecture Decision Records) folder — every irreversible decision gets one, starting with:
  * ADR 0002: language/runtime (Go for Core/CLI/SDK — single static binary, goroutine-native scheduler, git/terraform-grade CLI distribution; TypeScript only in the UI)
  * ADR 0003: serialization format (YAML canonical, JSON equivalent)
  * ADR 0004: content-addressing scheme (SHA-256 over canonical JSON)
  * ADR 0005: contract validation via JSON Schema (draft 2020-12) — language-neutral, replaces any runtime-specific validator
* Naming freeze: Worker, Contract, Artifact, Execution, Event, Workflow. Documented in `docs/glossary.md`.

Acceptance:

* `go test ./... -race` and `pnpm --filter ui test` green in CI on a clean clone.
* Glossary published; no forbidden vocabulary (Prompt, Agent, Chat, Memory) in public APIs.

---

### M1.1 — Domain Model & Serialization

Delivers: REQ-DEF-01..05 · REQ-WORKER-01 (struct+schema) · REQ-ARTIFACT-03 (types) · REQ-EVENT-01 (catalog).

Deliverables:

* Go structs + JSON Schemas (in `schemas/`, the canonical definitions — Go structs mirror them, tested for drift) for every domain object:
  * `Workflow` (id, version, nodes, edges, defaults, budget)
  * `Worker` (id, version, objective, constraints, tools[], contextPolicy, contract, model config)
  * `Contract` (goal, rules[], outputSchema, successCriteria, maxRetries)
  * `ContextPolicy` (enum + params: full | parent-only | artifacts[...] | diff-only | summary | none)
  * `Artifact` (id, type, contentHash, mimeType, metadata, producedBy)
  * `Event` (type, timestamp, executionId, nodeId?, payload)
  * `Execution` (id, workflowRef@version, state, graph snapshot, budget status, timestamps)
  * `Budget` (maxCostUsd, maxTokens, maxDurationMs, maxRetriesPerNode)
* YAML ⇄ JSON ⇄ Go struct round-trip, loss-free
* `workflow validate` logic: JSON Schema validation (`santhosh-tekuri/jsonschema`) + graph validation (no cycles, no orphan nodes, all edges resolve, all referenced artifacts producible)
* Canonical serialization (stable key order; custom JSON marshaler — Go maps don't guarantee order) — prerequisite for hashing/caching

Acceptance:

* Round-trip property tests pass (parse → serialize → parse = identical).
* Invalid workflows produce human-readable, positional error messages (file:line where possible).

---

### M1.2 — Artifact Store & Event Log

Delivers: REQ-ARTIFACT-01..04 · REQ-EVENT-02, REQ-EVENT-04 (snapshot).

Deliverables:

* Local artifact store: content-addressed (`.workflow/artifacts/<sha256>`), immutable, deduplicated
* Artifact types v1: Code, Markdown, JSON, Diff, File, Report, TestResult, Metrics
* Append-only event log per execution (`.workflow/executions/<id>/events.jsonl`)
* Event catalog v1: ExecutionStarted/Finished, WorkerStarted/Finished, ToolCalled/ToolResult, ArtifactCreated, ContractValidated, ContractViolation, Retry, Failure, CacheHit, CacheMiss, BudgetWarning, BudgetExceeded, Cancelled
* Execution record persistence: graph snapshot + config frozen at start (this is what makes audit replay possible)

Acceptance:

* Same content stored twice = one blob.
* An execution directory alone is sufficient to reconstruct the full timeline with zero external state.

---

### M1.3 — Workflow Runtime (Engine)

Delivers: REQ-RUNTIME-01..06 · REQ-WORKER-02 (executor seam) · REQ-BUDGET-01 (halt mechanics), REQ-BUDGET-02.

Deliverables:

* Graph scheduler: topological traversal, dependency resolution
* Parallel execution of independent nodes (goroutines + bounded worker pool; all shared state race-detector-clean)
* Conditional edges (predicate on upstream artifact/JSON path)
* Per-node retry with backoff; distinct handling for: transient errors (retry), contract violations (retry with feedback), fatal errors (fail node)
* Failure policies per node: fail-execution | continue | fallback-node
* Cancellation (SIGINT / API): `context.Context` propagated through every node/tool/model call; graceful, emits Cancelled, persists partial state
* Resumable executions: `--resume <executionId>` restarts from last incomplete node using persisted artifacts
* Budget enforcement hooks: check before each node dispatch and each model call; BudgetWarning at 80%, BudgetExceeded halts

Acceptance:

* Diamond graph (A → B,C → D) executes B and C concurrently; D receives both artifacts.
* Kill mid-execution → resume → completes without re-running finished nodes.
* Budget of $0.01 halts a workflow deterministically with a clear event and exit code.

---

### M1.4 — Workers, Contracts & Model Layer

Delivers: REQ-MODEL-01..05 · REQ-CONTRACT-01..03, REQ-CONTRACT-04 (examples) · REQ-CTXPOL-01..03 (recording) · REQ-WORKER-01..03 (execution) · REQ-BUDGET-03, REQ-BUDGET-01 (real cost) · REQ-EVENT-03 (hash-chain retrofit) · NFR-SEC-01 (provider hygiene), NFR-SEC-02.

Deliverables:

* Model provider abstraction: **Anthropic + OpenAI, both shipped here** (OpenAI is the default — cheaper), each a **hand-rolled `net/http` client** (no vendor SDK — ADR 0006; the official SDKs force a Go 1.24 bump and drag in AWS/GCP/gRPC/OTel/Azure transitively). Vendor types stay isolated behind the `Provider` interface.
* Self-hosted models via the OpenAI client's configurable base URL (REQ-MODEL-04): any OpenAI-compatible endpoint (Ollama, vLLM, llama.cpp server) works with zero engine changes; API key optional for keyless endpoints
* Event log hash-chain retrofit (REQ-EVENT-03, ADR 0007): every event carries the hash of its predecessor; verification routine detects edit/deletion/truncation — done now, before real executions exist to migrate
* Contract compiler: Contract → system/user message construction (this is the ONLY place prompts exist; internal, never exposed)
* Output enforcement pipeline:
  1. parse model output → 2. validate against `outputSchema` (JSON Schema) → 3. on violation, retry with structured validation errors appended → 4. after `maxRetries`, emit ContractViolation + fail node
* Token & cost accounting per call, aggregated per node and per execution
* Context Policy resolver: given policy + execution state, produce exactly the context slice the Worker may see; log what was included (auditable)

Acceptance:

* A Worker with schema `{score: number, issues: string[]}` never yields unvalidated output downstream.
* Forced malformed output (test fixture) triggers retry-with-feedback, visible in events.
* Reviewer with `diff-only` policy demonstrably receives no planning context (assert on compiled context in tests).

---

### M1.5 — Tool Interface & Built-in Tools

Delivers: REQ-TOOL-01..04 · NFR-SEC-03 (threat model v1).

Deliverables:

* Tool interface: `{name, version, inputSchema, outputSchema, execute()}` — schemas make tools cacheable and auditable
* Built-in tools v1:
  * Filesystem (scoped to workspace root, read/write/list)
  * Terminal (allowlist of commands per workflow, timeout, captured stdout/stderr as Artifact)
  * Git (status, diff, add, commit, branch; no push in MVP)
  * HTTP (GET/POST, domain allowlist per workflow)
* Tool sandboxing rules documented (workspace root confinement, command allowlists)
* Tool calls emit ToolCalled/ToolResult events with full payloads

Acceptance:

* Terminal tool running `npm test` produces a TestResult artifact with pass/fail + output.
* Filesystem tool cannot escape workspace root (path traversal tests).

---

### M1.6 — Node Cache (local)

Delivers: REQ-CACHE-01..03, REQ-CACHE-04 (core modes).

Deliverables:

* Cache key = SHA-256 over canonical JSON of: {workerId@version, contractHash, resolved workflow inputs, resolved input artifact hashes, model+params, tool versions, contextPolicy}
* Cache storage reuses artifact store; cache index maps key → artifact set + recorded events
* Cache modes: `--cache=on|off|readonly`
* CacheHit replays the node's recorded artifacts and cost=0 into the new execution
* `workflow cache ls | inspect <key> | clear`
* Invalidation is automatic and total: any input change = new key (no partial/fuzzy matching in MVP)

Acceptance:

* Run flagship demo twice unchanged → second run: 100% cache hits, $0.00, <2s.
* Change one reviewer's contract → only that reviewer + downstream (Fixer, TestRunner, Commit) re-execute.

Milestone gate: **domain model, events and artifacts frozen here. UI work may begin.**

---

### M1.7 — Replay

Delivers: REQ-REPLAY-01..03 (core; CLI surface in M1.9, docs page in M1.15).

Deliverables:

* Audit replay: `workflow replay <id>` — renders recorded execution (timeline, events, artifacts) with zero model calls, zero cost
* Re-execution: `workflow replay <id> --execute` — re-runs with frozen workflow/version/graph/contracts; cache applies
* Divergence report on re-execution: which nodes were cached (identical) vs re-executed (new outputs), side-by-side artifact diff for re-executed nodes
* Docs page: "What replay guarantees (and what it can't)" — the honesty page

Acceptance:

* Audit replay of any past execution works offline.
* Divergence report correctly classifies cached vs fresh nodes.

---

### M1.8 — Versioning

Delivers: REQ-VERSION-01..03 (core; CLI surface in M1.9).

Deliverables:

* Semantic versions on Workflow, Worker, Contract, Tool
* Content-hash pinning: an Execution stores exact hashes, not just version strings
* Immutability rule enforced: editing a definition without bumping version = validation error if hash differs from registry
* `workflow export <name>@<version>` → single portable bundle (workflow + workers + contracts, no secrets)

Acceptance:

* Old executions replay correctly after definitions have moved on.
* Tampered definition with unbumped version is rejected with a clear error.

---

### M1.9 — CLI

Delivers: REQ-CLI-01..04 · NFR-CLI-01 · REQ-CACHE-04 (CLI), REQ-VERSION-03 (CLI), REQ-REPLAY-03 (CLI).

Deliverables:

* Single static binary (cobra for commands): cross-compiled darwin/linux/windows via goreleaser; distribution: GitHub Releases + Homebrew tap + `go install`
* Commands: `run`, `replay`, `inspect`, `validate`, `export`, `cache`, `init` (scaffold), `list`
* `run` flags: `--input`, `--budget`, `--cache`, `--resume`, `--concurrency`, `--json` (machine-readable event stream to stdout)
* Live terminal rendering: per-node status, spinner→check, running cost, cache badges
* `inspect <executionId>`: tree view of graph, per-node cost/tokens/duration, artifact listing, `--node <id>` drill-down
* Exit codes: 0 success, 1 node failure, 2 budget exceeded, 3 validation error, 130 cancelled
* Zero-config start: `workflow init && workflow run examples/hello.yaml` works with only the default provider's key set (`OPENAI_API_KEY`; or `ANTHROPIC_API_KEY` if the workflow selects Anthropic)

Acceptance:

* Feels like git/terraform: static binary, instant startup (<50ms to first output), helpful errors, `--help` everywhere.
* `--json` stream is stable enough for the UI to consume (same event schema).

---

### M1.10 — SDK (Go)

Delivers: REQ-SDK-01..03.

Deliverables:

* Go SDK (same module as the engine — embeds it, no subprocess): `workflow.New`, `workflow.Worker`, `workflow.Contract`, `workflow.Parallel`, `workflow.Merge`, `Run(ctx, ...)`
* SDK compiles to the same canonical format as YAML (no privileged path)
* Programmatic execution API: `exec, err := wf.Run(ctx, opts)`; event subscription via channel: `for ev := range exec.Events()`
* Typed artifact access via generics: `workflow.Artifact[ReviewReport](exec, "reviewerA")`
* Published as Go module; semver from day one
* TypeScript SDK explicitly deferred to Phase 2 (M2.6) — it will generate canonical YAML/JSON consumed by the Go engine

Acceptance:

* Flagship demo expressible in ≤100 lines of SDK code.
* YAML-defined and SDK-defined identical workflows produce identical content hashes.

---

### M1.11 — Interface: Shell & Canvas (React Flow)

Delivers: REQ-UI-01 · `serve` command of REQ-CLI-01.

Deliverables:

* Single-workspace layout: Canvas (center), Inspector (right), Timeline/Logs/Metrics/History (bottom). No page navigation.
* Visual builder: drag-and-drop nodes, edge drawing, node config forms generated from the JSON Schemas in `schemas/` (contracts, policies, budgets) — the same schemas the Go engine validates against, zero drift
* Import/export: reads and writes the Core YAML/JSON directly — byte-stable round-trip, no proprietary format
* Keyboard-first: command palette (⌘K), shortcuts for run/validate/zoom/select
* Design system per UI Philosophy: neutral palette, no gradients, no glassmorphism; Linear/GitHub density

Acceptance:

* A workflow built in UI, exported, runs unmodified via CLI (and vice versa).
* Round-trip does not reorder or reformat user YAML beyond canonicalization.

---

### M1.12 — Interface: Live Execution & Timeline

Delivers: REQ-UI-02.

Deliverables:

* Execution transport: `workflow serve` — the Go binary exposes a local HTTP + WebSocket server streaming the same event schema as `--json`; the UI is a pure client (this same server interface becomes the hosted control plane in Phase 2)
* Live canvas states: queued / running (animated edge flow) / succeeded / failed / cached (distinct badge) / skipped
* Timeline: horizontal per-node bars (Gantt-style), parallel lanes visible, cache hits visually distinct, running cost ticker
* Artifacts appear in real time as produced

Acceptance:

* Flagship demo watched live shows 3 reviewers in parallel lanes, then Fixer, then tests — with zero polling jank.

---

### M1.13 — Interface: Inspector & Artifact Viewer

Delivers: REQ-UI-03, REQ-UI-04 · REQ-CTXPOL-03 (Inspector surface).

Deliverables:

* Inspector (click node): Goal, Contract (rendered, with schema), validation result, resolved context (what the Worker actually saw — the context policy made visible), inputs, outputs, events, retries, cost/tokens/duration
* Artifact viewers: Diff (side-by-side + unified), Markdown (rendered), JSON (tree + raw), Code (syntax highlight), File (download), TestResult (pass/fail summary + logs), Report
* Event log view: filterable by node/type, raw payload expandable
* No modals for primary flows; inspector is a panel

Acceptance:

* Every event type and artifact type has a non-raw rendering.
* "What did this Worker see?" answerable in one click.

---

### M1.14 — Interface: Metrics & Templates

Delivers: REQ-UI-05 · REQ-METRIC-01..03 (local) · REQ-CONTRACT-04 (templates), REQ-CONTRACT-05 (verifier pattern).

Deliverables:

* Metrics panel per execution: total cost, per-node cost breakdown, tokens, duration, cache hit rate, retries, contract violations, failures
* Cross-execution list view: history table with cost/duration/status columns, sortable
* Curated template gallery: PR Review, Test Generator, and Change Risk Analysis as one-click imports
* Template = plain Core bundle from `workflow export` (dogfooding M1.8)

Acceptance:

* New user: open UI → pick template → set API key → run → watch → inspect, in under 5 minutes, no docs.

---

### M1.15 — Product Proof & Practical Workflows

Delivers: NFR-SEC-04 · REQ-REPLAY-03 (honesty page) · REQ-UI-04/05 (product refinement).

Deliverables:

* Three curated, read-only workflows with bounded spend: PR Review, Test Generator, Change Risk Analysis
* Semantic result viewers for review reports, generated code, HTTP responses, and risk analysis; raw JSON remains an explicit fallback
* Cost and token charts by node, plus output-first Inspector disclosure and a reduced workspace tab set
* Advanced mutating workflows remain in `examples/` as source references but are not published in the beginner gallery
* Docs site: quickstart, concepts (one page per domain object), CLI reference, SDK reference, replay-honesty page, cache deep-dive, writing-contracts guide
* Example gallery in repo (`examples/`), each with README + expected cost

Acceptance:

* A first-time user can import and start any published template without cloning the target repository or editing YAML.
* Every published template has at least two visible nodes and no more than two model calls on its main path;
  the analysis and generation templates each have three visible steps.
* Generated code is syntax-highlighted, analysis is charted, and large/raw artifacts stay within bounded scroll regions.

---

### M1.16 — Human-Controlled Mutations

Delivers: REQ-RUNTIME-07 · REQ-UI-06.

Deliverables:

* ADR defining persistent approval checkpoints, event semantics, CLI behavior, and which tool operations count as mutations
* Runtime pause/resume checkpoint before the first filesystem write, terminal mutation, Git mutation, or non-GET HTTP call
* Proposed-change view with formatted diff, affected paths, estimated remaining cost, and explicit Approve/Reject actions
* Approval is the default for mutating workflows; unattended mode requires an explicit workflow or run-level opt-in
* Retry/resume continues from the checkpoint without repeating completed model calls

Acceptance:

* Closing the UI or restarting `wee serve` while approval is pending cannot turn the pause into approval or lose the execution.
* No mutating tool call is emitted before approval; rejection records a terminal, auditable outcome.
* A PR Auto-Fix run can review and propose a patch, pause, show the diff, and continue only after a human approves it.

---

### M1.17 — Release Readiness

Delivers: Phase 1 exit criterion.

Deliverables:

* Top-level README centered on the reliable read-only path, with an unedited product walkthrough
* First-time-user usability pass across install, provider setup, template import, run, inspect, retry, and replay
* Tagged v0.1.0, release binaries, Homebrew tap, published Go module, and launch-post drafts

Acceptance (Phase 1 exit):

* One unedited recording: install → import PR Review → run against a public PR → inspect the semantic result and metrics → replay. Under 5 minutes.
* One unedited mutating-workflow recording demonstrates the persisted human approval checkpoint and contains no unapproved write.
* A senior engineer reading only the README and one example can explain Contracts, Context Policies, Node Cache, and approval checkpoints correctly.

---

## PHASE 2 — LOCAL-FIRST PRODUCT

Goal: a developer or small team can download `wee`, run it locally or self-host it on their own machine/VM, and trust it for real engineering workflows every week. Phase 2 prioritizes product quality before cloud: usability, observability, control, robust execution, safe repository mutation, and packaging. The Core stays open source and self-hostable; hosted operation remains a later convenience layer over the same runtime, never a separate product.

Exit criterion: **a real developer can install WEE, run three practical workflows against public or local repositories, understand outputs/costs/failures without raw JSON, retry/replay safely, and trust any mutating workflow because it pauses for explicit approval before writing.**

---

### M2.0 — UX Reset

Deliverables:

* Replace the remaining boilerplate interface with a developer-tool shell: dense, scan-friendly, stable layout
* Redesign the canvas, Inspector, Timeline, Logs, Metrics, History, Template gallery, Settings, and empty states as one coherent workspace
* Make run setup guided: provider configuration, workflow inputs, budget, cache mode, and workspace root are visible before execution
* Make failures legible at the point of action: node card, timeline row, inspector, and logs all agree on status and cause
* Remove dead UI paths, unused tabs, placeholder components, and examples that do not support the local-first product story

Acceptance:

* First-time user can import a practical workflow, configure inputs/provider/budget, run, inspect, and replay without editing YAML.
* No primary product surface shows unbounded raw JSON by default.
* Responsive desktop and mobile screenshots show no overlapping controls or unreadable primary text.

---

### M2.1 — Output & Observability

Deliverables:

* Semantic viewers for every artifact type: code, diff, markdown/report, JSON tree, HTTP response, test result, metrics, risk/analysis
* Syntax-highlighted code viewer with language detection, copy/download, line wrapping controls, and bounded height
* Diff viewer that makes generated fixes and proposed mutations reviewable before any write
* Charts for cost, tokens, duration, cache hits, retries, failures, contract violations, and savings attribution
* Execution comparison: replay/divergence output visible without leaving the UI
* Logs stay filterable and structured; raw event payloads remain available as an explicit debug fallback

Acceptance:

* A user can answer "what happened, what did it cost, what was reused, and why did this node fail?" from the UI in under one minute.
* Large artifacts stay readable and bounded; no artifact can expand the layout into unusability.

---

### M2.2 — Local Control Plane

Delivers: REQ-CTRL-01..07 · NFR-CTRL-01 (see [spec/control-plane.md](spec/control-plane.md); decision in
[ADR 0012](adr/0012-local-control-plane.md)).

Deliverables:

* `wee serve` becomes a durable local service: executions, artifacts, cache, settings, and workflow catalog survive restarts
* Run controls: start, cancel, retry failed, retry from node, resume, replay, clear cache for workflow/node, export execution bundle
* Budget and cache controls are editable before run and visible during run
* Settings persist reliably: provider keys/references, base URLs, default budget, workspace root, template paths
* Long-running executions surface heartbeats/progress and never look silently stuck

Acceptance:

* Killing and restarting `wee serve` does not lose completed executions, settings, cache index, or pending resumable state.
* Retrying a failed node does not repeat completed upstream work or pay for cached nodes again.

---

### M2.3 — Workflow Authoring & Practical Examples

Deliverables:

* Workflow/Worker/Contract editing becomes practical: validation inline, version bump guidance, schema-aware fields, and safe rollback to previous definitions
* Template gallery expands around real developer jobs: Change/Diff Review, Test Generator, Change Risk, Bug Investigation, Release Notes, Refactor Plan, Dependency Audit
* Each template has guided inputs, expected cost, expected runtime, required tools, and a read-only/mutating safety label
* Change-source adapters stay workflow-defined, not Core-defined: public patch/diff URLs, GitHub PRs, GitLab merge requests, Bitbucket pull requests, local `git diff`, and local files should be expressible with generic HTTP/git/filesystem tools
* Remote public repository workflows work without cloning when the workflow only needs public HTTP data; local workflows work from a checked-out repository without any forge account
* Example READMEs show the intended output, budget profile, and when cache/replay should help

Acceptance:

* A new practical example can be authored, validated, imported, run, replayed, and exported without hand-editing generated UI state.
* Published templates avoid surprise spend and declare whether they can write before a user starts them.
* The published catalog demonstrates at least two change-source shapes, one of which is not GitHub.

---

### M2.4 — Robust Runtime

Deliverables:

* Structured error taxonomy across engine/tools/providers with machine-readable codes and human-readable remediation
* Provider resilience: 429/5xx retry policy, Retry-After support, timeout controls, partial-output handling, and clear provider diagnostics
* Cancellation/resume audit: cancellation propagates through model/tool calls, writes terminal events, and leaves resumable state when possible
* Artifact limits: size quotas, large output streaming, truncation summaries, retention controls, and garbage collection
* Secrets handling hardened: env/keychain references, redaction scans across events/artifacts/cache/export
* Deterministic scheduling audit for reproducible event ordering where completion order is the same

Acceptance:

* A failure caused by rate limits, missing files, provider config, contract violation, timeout, or budget limit points to the exact node and likely fix.
* Soak and stress tests run in CI or scheduled CI without leaks or unbounded storage growth.

---

### M2.5 — Safe Mutations

Deliverables:

* ADR defining persistent approval checkpoints, event semantics, CLI behavior, and which tool operations count as mutations
* Runtime pause/resume checkpoint before filesystem writes, terminal mutations, Git mutations, or non-GET HTTP calls
* Proposed-change view with formatted diff, affected paths, command/API preview, estimated remaining cost, and explicit Approve/Reject actions
* Approval is the default for mutating workflows; unattended mutation requires explicit run-level opt-in
* Change Auto-Fix path: review, propose patch, test, create branch/commit locally, and optionally open a forge PR/MR only through an explicit workflow-defined integration after approval

Acceptance:

* No mutating `ToolCalled` event exists before a matching approval event across normal run, retry, cancellation, and resume.
* Closing the UI or restarting `wee serve` while approval is pending cannot turn the pause into approval or lose the execution.

---

### M2.6 — Self-Hosted Packaging

Deliverables:

* Single-binary install path polished: `wee init`, `wee serve`, `wee run`, `wee inspect`, `wee replay`, `wee cache`
* Docker image and Docker Compose for a small self-hosted service
* Config directory, data directory, migration path, backup/restore commands, and upgrade notes
* CLI output feels like a developer tool: fast startup, helpful `--help`, clear progress, stable `--json`, actionable errors
* Accessibility pass and performance budget: canvas interactive at 200 nodes; event stream remains responsive during large outputs

Acceptance:

* A user can install from release assets or run Docker Compose, start the service, run a template, stop/restart, and keep history/cache intact.
* A senior engineer can understand local/self-hosted operation from README plus one example.

---

### M2.7 — Team Self-Hosted

Deliverables:

* Multi-user self-hosted workspaces with simple auth, API tokens for CLI, and local RBAC: Owner / Editor / Viewer
* Shared execution history, shared node cache, shared template library, and execution links inside the self-hosted instance
* Version comparison for workflows and executions: graph diff, contract diff, divergence view
* Team dashboard: recent executions, cost by workflow/member, cache savings, failure trends
* Audit log: who ran, edited, approved, rejected, shared, or deleted what

Acceptance:

* Member A runs a workflow; Member B's run reuses shared cache where keys match and shows the saved cost.
* An execution link answers "what happened and why" for another team member without a separate explanation.

---

### M2.8 — Managed Runtime Readiness

Deliverables:

* Hosted/managed architecture plan for operating the same self-hosted product: control plane, runners, isolation, key management, retention, billing hooks
* Security baseline for managed operation: dependency scanning, backups, restore drill, data deletion, incident runbook, pen-test plan
* Pricing/onboarding drafts based on the local-first value loop: solo local user → self-hosted team → managed convenience
* Case study target: one real team, real workflow, real numbers for cache savings and review time saved
* Public API stability plan and release criteria for v1.0.0

Acceptance (Phase 2 exit):

* A small team uses the self-hosted product weekly on real work with shared cache savings visible.
* Managed runtime can be started as a business decision without changing the product architecture.

---

## Experience track (M2.9–M2.13)

Added 2026-07-21 (owner decision). These milestones turn the functional local product into one that is
**inevitable to notice and useful on sight** for a developer, SM, PO, PM, or CTO. They **branch after M2.2
(control plane) and M2.3 (authoring)** and can be pulled forward ahead of M2.4–M2.8 — the dependency graph
below shows the branch. They add normative behavior, so their spec IDs
([connections](spec/connections.md), [notifications](spec/notifications.md),
[ui](spec/ui.md) REQ-UI-07..16 + NFR-UI-01..02) and decisions
([ADR 0013](adr/0013-connections-model.md), [ADR 0014](adr/0014-notifications-model.md),
[ADR 0015](adr/0015-ui-shell-and-visual-system.md)) were written before implementation, per the Phase 2
rule. The Phase 2 exit criterion now also requires the experience track: outputs, costs, failures, and
status must be understandable and pilotable, not merely present. M2.12 (Model Transparency & Template Demo)
and M2.13 (Flagship Public Proof) were added 2026-07-22 on the same track, branching after M2.10; M2.12's
spec IDs (REQ-UI-17..19, REQ-WORKER-08) and [ADR 0017](adr/0017-worker-description-field.md) were likewise
written before implementation.

### M2.9 — Connections & Configuration Experience

Delivers: REQ-CONN-01..06 · NFR-CONN-01 · REQ-UI-16 (see [ADR 0013](adr/0013-connections-model.md)).

Deliverables:

* Connections as named, non-secret reference bundles in workspace settings: add, edit, remove — replacing the hardcoded provider/field list
* Provider connections bound to the existing `Provider` registry: OpenAI (default), Anthropic, and Kimi/Moonshot as an OpenAI-compatible endpoint via base-URL override — no new engine code
* Source connections (GitHub, GitLab, Bitbucket, local repository path, public patch/diff URL) consumed only through generic HTTP/git/filesystem tools; **no forge-specific code in Core**
* "Add connection" surface with presets (base URL, token header shape, typical scopes) as client convenience metadata only
* Secret lifecycle made unambiguous: set/unset badge, **Save** on first set, **Update** once set, **Clear** — never rendering a stored secret value
* Workflows reference connections by id; resolution recorded in the frozen snapshot as references, never secrets

Acceptance:

* A user adds a new model provider (including Kimi) and a non-GitHub source without editing code, and runs a workflow against each.
* No secret value is ever written to settings/snapshot/events/export/logs or rendered in the UI; `core/` contains no forge-named package.

**Depends on:** M2.2, M2.3.

### M2.10 — Professional Shell & Visual System

Delivers: REQ-UI-07..15 · NFR-UI-01, NFR-UI-02 (see [ADR 0015](adr/0015-ui-shell-and-visual-system.md)).

Deliverables:

* Design-token layer (color, elevation, radius, motion, spacing) with light and dark themes (system preference + explicit toggle), both contrast AA
* Expressive-but-disciplined visual language per the amended UI/UX laws: depth, restrained gradients, purposeful motion — Linear/Vercel/Figma standard, never consumer-AI-toy
* Themed dot/grid "whiteboard" canvas; readable initial layout; new nodes never overlap; explicit re-layout action
* Multi-document workspace tabs with a "+" to create/open, per-tab unsaved-edit indicator, and safe close for unsaved/running documents — distinct from execution/run tabs
* Command palette (⌘K) as the interaction spine: icons, shortcut hints, and contextual actions (run, cancel, settings, templates, theme, add connection, jump to node)
* Expand-to-modal editor with markdown for long-text fields, editing the canonical value so content hashes stay byte-stable
* Dashboard-style KPI/observability surface: primary figures prominent, detail behind progressive disclosure, bounded and readable
* One centralized status/signal system: color **and** icon **and** label, color-blind-safe, read from a single module
* Guided first-run onboarding from empty state to first successful run, with in-context concept explainers
* In-app docs/help access, versioned to the running binary
* Accessibility pass (WCAG 2.1 AA) and a performance budget: canvas interactive at 200 nodes, dense surfaces responsive; no silent telemetry

Acceptance:

* A first-time user reaches a first successful run from an empty workspace guided by the UI, in light or dark theme, fully by keyboard.
* Status is legible to a color-blind user; the canvas stays interactive at 200 nodes; screenshots read as a professional developer tool.

**Depends on:** M2.2, M2.3.

### M2.11 — Notifications & Alerts

Delivers: REQ-NOTIFY-01..05 · NFR-NOTIFY-01 (see [ADR 0014](adr/0014-notifications-model.md)).

Deliverables:

* In-app notification center: transient toasts plus a persistent, dismissible list
* Browser/OS notifications (opt-in, permission-gated) for backgrounded tabs, degrading gracefully to the in-app center
* Configurable rules: per-event-type toggles, threshold rules (cost/duration/on-failure), and quiet hours — persisted in settings, no secrets
* All triggers derived from the existing event stream; **no new event type, no writes to the hash-chained log**
* Off-machine delivery (webhook/Slack/email) explicitly left as a workflow-defined integration, never a Core notifier
* Notifications carry status/identifiers/metrics only — never artifact content or secret material

Acceptance:

* A user starts a long run, backgrounds the tab, and is notified on completion/failure per their rules; quiet hours suppress as configured.
* The event catalog and hash chain are unchanged; no notification path in `core/engine` delivers off-machine.

**Depends on:** M2.10 (shell/notification center), M2.2 (event stream).

### M2.12 — Model Transparency & Template Demo

Delivers: REQ-UI-17..19 · REQ-WORKER-08 · `pr-review-autofix` template-demo readiness (see
[ADR 0017](adr/0017-worker-description-field.md)). Adds normative behavior, so its spec IDs were written
before implementation per the Phase 2 rule.

Deliverables:

* Per-node model transparency in the UI: the canvas encodes model-backed (Worker) vs deterministic (Tool)
  nodes through the single status/signal module (color and icon and label, color-blind-safe, NFR-UI-01); the
  Inspector shows, for a model-backed Worker, its name (`id`), version, and description, plus the resolved
  model as `provider / model-id`; for a deterministic tool node, an explicit "no model" plus the tool name
  and version. The displayed model is the resolved one (after connection resolution), consistent with the
  frozen snapshot.
* New optional `Worker.description` field (distinct from `objective`), added to `schemas/worker.schema.json`,
  the Go struct, and the SDK, with round-trip/drift tests; a narrow, disclosed exception to the M1.6 domain
  freeze recorded in [ADR 0017](adr/0017-worker-description-field.md) (precedent
  [ADR 0008](adr/0008-tool-backed-graph-nodes.md)). It is hashed as part of the definition but never compiled
  into model context.
* `pr-review-autofix` published as a selectable template in the gallery/import path used by the public demo,
  with write-capable metadata, required connection/input hints, the approval checkpoint preserved, and model
  vs deterministic node descriptions visible in the UI.
* A five-minute demo path documented for the template: import, configure connections/inputs, run to approval,
  inspect model vs deterministic nodes, and understand write-capable safety before approval.

Acceptance:

* Opening pr-review-autofix in the UI, a viewer can tell at a glance which nodes call a model and which are
  deterministic; one click reveals the resolved provider/model id and the Worker name/version/description.
* The template gallery offers `pr-review-autofix`; importing it creates the workflow needed for the public
  demo with the approval gate and write-capable warning intact.
* The UI's model/deterministic split matches the published workflow diagram for pr-review-autofix (6 model,
  7 deterministic).

**Depends on:** M2.10 (shell, Inspector, status module); M2.3 (done). Branches after M2.10.

### M2.13 — Flagship Public Proof

Delivers: product-proof acceptance for the flagship demo built in M2.12.

Deliverables:

* Target selection for a known, low-risk issue in Bitcoin Core or another reputable public repository where a
  small contribution is appropriate, with rationale recorded before running the workflow.
* One real, recorded end-to-end run of the imported `pr-review-autofix` template against the selected public
  target in a disposable local clone, through the M2.5 approval checkpoint to a real local commit, with real
  cost/tokens/metrics captured.
* Evidence bundle for the flagship demo: execution id, commit hash, selected provider/model, cost/tokens/
  metrics, and screenshots/video stills; the example README's "not yet re-validated against a real repo" note
  is closed with the run's figures.
* Public contribution handoff: prepare or open a draft PR only after explicit owner approval, and record the
  PR URL or the reason the contribution stopped at local commit.

Acceptance:

* One recorded run reviews a real PR, pauses at the approval checkpoint, and on approval applies, tests, and
  commits in a throwaway clone, with real metrics and no unapproved write (REQ-RUNTIME-07 upheld).
* The flagship proof either opens a draft PR for the accepted local commit against the selected public
  repository or records why the contribution stopped at local commit.

**Depends on:** M2.12 (template + model transparency); M2.5 + M2.3 (done).

## Model routing track (M2.14)

Added 2026-12-03 (owner decision). Workers pin one model today, chosen by judgement. This track makes the
choice **measured and recorded**: cheaper-first execution with escalation, offline evaluation of candidate
models over recorded inputs, and a labeled dataset a learned router could train on. It branches after M2.13
and is pulled forward ahead of M2.7 by the owner. Spec IDs ([routing](spec/routing.md)) and
[ADR 0018](adr/0018-model-cascade.md) were written before implementation, per the Phase 2 rule.

### M2.14 — Model Routing & Evaluation

Delivers: REQ-ROUTE-01..09, 12, 14 · REQ-BUDGET-04 · REQ-EVENT-01 (`ModelEscalated` catalog extension).

Deliverables:

* **Cascade:** optional `model.cascade` tiers on a Worker; escalation on Contract violation only; every
  escalation recorded as `ModelEscalated`; `WorkerFinished`/`Failure` name the answering provider/model.
* **One duration allowance:** every attempt and tier draws from the execution's `maxDurationMs`; deadline
  exhaustion is reported apart from provider timeouts; approval pauses are excluded by declared policy and
  a resume never restarts the clock.
* **Evaluation:** `core/eval` runs a Worker's recorded inputs against candidate models without touching the
  original executions, the cache, or the definition; scorecard with pass rate, agreement (95% Wilson
  interval), cost, latency; spend cap; a recommended model as a *proposal* a human versions.
* **Dataset:** `wee dataset export` — one JSONL row per recorded invocation and per counterfactual result,
  hashes only by default.
* **CLI:** `wee eval` and `wee dataset export` over `core/eval`. The workspace HTTP surface follows in M2.16
  (REQ-ROUTE-13); the SDK entry point stays in the backlog.
* **Report export:** a labeled-cohort report in the versioned format the Evaluations workspace already reads
  (REQ-ROUTE-14, REQ-UI-25), with candidate identity, expected and observed labels, cost, latency, and trace
  links. Missing annotations never become a labeled quality claim.
* **Watcher:** `wee watch` starts runs from real traffic: pull requests opened/updated and merges into a
  watched branch, deduped, rule-gated with a daily spend cap, read-only toward GitHub.
* **Reference templates:** `pr-review` declares a cascade and is the reference example for it;
  `change-risk` runs from the merge watcher (compare URL) and is the second evaluation dataset.
* **Proof:** one real scorecard over recorded `pr-review-autofix` executions, under a US$ 3 total spend.

Acceptance:

* A Worker with a cascade whose cheap tier violates the Contract finishes on the next tier, and the log
  shows `ModelEscalated` with both models and the escalation's cost.
* Tiers that each finish inside their provider timeout but together pass `maxDurationMs` halt with
  `BudgetExceeded` (`dimension: "duration"`), not a provider timeout.
* `wee eval` over recorded executions prints and persists a scorecard, never exceeds its spend cap, and
  leaves the original executions verifiable (`Verify` passes) and the cache untouched.
* The recommendation names the cheapest candidate meeting the thresholds and applies nothing.
* `wee watch` starts one run per new PR head and per new watched-branch head, and none again after a restart.

**Depends on:** M2.13 (recorded flagship executions to evaluate); M1.4 contract retry; M1.7 replay.

### M2.15 — Visual Identity & Guided UX

Delivers: REQ-UI-20..25 · preserves NFR-UI-01..02 and restores the bundled template path (REQ-UI-05).

* A clearer workspace hierarchy with a distinct visual identity in both themes.
* An actionable first-use canvas, browsable template requirements, and guidance from run inputs to results.
* Responsive access to workflow details and run activity, with keyboard-operable dialogs.
* A home screen with zero workflow tabs, inline tab renaming, a tour, and a clear path to recorded runs.
* A frontend workspace for comparing model candidates and inspecting evidence from local evaluation reports.

**Depends on:** M2.10 and M2.13. Prioritized by the owner before M2.14 resumes.

### M2.16 — Workspace Watches & Evaluation Jobs

Delivers: REQ-ROUTE-13 (HTTP surface), REQ-ROUTE-15.

Every surface the M2.15 workspace marks as planned gets its real backend here, on top of the M2.14 watcher
and evaluator. No new engine logic: the workspace calls the same code as `wee watch` and `wee eval`.

* **Branch watches as an input source:** save, pause, and resume a watch on a GitHub branch or its pull
  requests from the workspace. The watch uses the same configuration and dispatch ledger as `wee watch`,
  validates the source connection and the workflow input it fills, and shows the last check, the observed
  head, starts, rule skips, failures, and unresolved dispatches. Each started run names its watch and
  triggering commit and links to its execution.
* **Evaluation jobs:** start an evaluation from the workspace with a pinned cohort, candidates, and a spend
  cap; follow progress; cancel. Completed, partial, and interrupted jobs survive a restart with their
  accounted spend.
* **Saved reports:** the Evaluations workspace opens reports from the evaluation history as well as from a
  local file. Opening a saved report never dispatches a model call.

Acceptance:

* A watch saved for an isolated repository starts one run for a new head, the run's input and execution are
  reachable from the watch, and after the service is recreated with the same volumes the head is not
  dispatched again.
* An evaluation started from the workspace respects its spend cap, can be cancelled, and its report (complete
  or partial) reopens from history after the service is recreated, with source execution links intact.

**Depends on:** M2.14 (watcher, evaluator, report export) and M2.15 (workspace surfaces).

### M2.17 — Routing-Ready Template Catalog

Delivers: REQ-ROUTE-16, REQ-ROUTE-17.

The shipped catalog becomes six templates. Each one produces comparable, labelable decisions from real
traffic, so the workspace demonstrates routing and evaluation on its own data.

* **Kept:** `change-risk`, `pr-review` (cascade reference), `pr-review-autofix` (flagship).
* **New `issue-triage`:** classifies a new issue by type, priority, and area. Label source: the labels
  maintainers apply later, read back from GitHub. Trigger: `issue` watch.
* **New `ci-failure-triage`:** classifies a failed CI run as flaky, infrastructure, test, build, or
  dependency. Label source: whether a later attempt on the same commit passed without a code change, read
  from the CI API. Trigger: `workflow_failure` watch.
* **New `api-break-check`:** classifies a Go pull request's public API impact as none, additive, or breaking.
  Label source: `apidiff` between base and head, run by the terminal tool. Trigger: `pull_request` watch.
* `dependency-audit`, `refactor-plan`, `release-notes`, and `test-generator` leave the shipped catalog and
  stay in `examples/`. Model pins are reviewed against the current provider lineup.

Acceptance:

* Every shipped template passes the catalog check (agreement path, label source, trigger).
* Each new template has one real run and one evaluation over at least ten labeled cases, within the spend
  cap recorded in the execution plan.

**Depends on:** M2.14 (watcher, evaluator, cascade).

### M2.18 — Workflow Library & Guided Product

Delivers: REQ-CTRL-08..10, REQ-UI-26..29, REQ-UI-37..43.

The product is easy for a first-time user and complete for an experienced one, with a premium presentation
in the M2.15 visual direction.

* **Workflow library:** a simple manager for saved workflows (list, search, create, open, rename, duplicate,
  import, export, delete) persisted by the service, with versions and restored tabs.
* **Guided tour:** anchored to real controls and advanced by the user's own actions.
* **Recorded demo:** a shipped execution plays back on the canvas with no credentials and no spend.
* **For experienced users:** CLI and SDK references in Help, a copyable `wee` command for each run, and
  keyboard access to every workspace action.
* **Presentation pass:** typography, spacing, motion, and empty states across the workspace, reviewed in a
  desktop and mobile browser in both themes.
* **Editor and home:** add and delete steps from the canvas, choose a step's model on the step, a clearer
  step settings panel with Markdown import, a formatted step output viewer, and a home that leads with run
  totals and what is active now. Evaluations stays hidden until `wee eval` can produce a report.
* **Tool steps people can trust:** forms built from each tool's schema, the permissions the step runs
  under shown before a run, and Test step to run one step on its own (ADR 0022).

Acceptance:

* A new user goes from an empty workspace to a recorded result through the tour, with or without a key.
* A workflow edited in the UI survives a reload and a container recreation, with its versions.
* A copied `wee` command reproduces a run from the terminal.

**Depends on:** M2.15. Independent of M2.14, M2.16, and M2.17; the owner sets the order.

### M2.19 — Human Review Checkpoints

Delivers: REQ-RUNTIME-09, REQ-UI-30..31 · extends REQ-EVENT-01 (`ApprovalChangesRequested`,
[ADR 0019](adr/0019-request-changes-at-approval-checkpoints.md)).

A paused run asks a person to approve, request changes, or reject, and the run's history keeps every
decision.

* **Request changes:** the reviewer's feedback re-runs the Worker that produced the proposal, with its
  previous output and the feedback in its context. Upstream work is reused. At most three rounds per target.
* **Reject with a reason**, recorded with the decision.
* **Review panel:** opens on its own when a run pauses, with the complete proposed change and the three
  decisions; the canvas and notifications point to it.
* **Decision history** for live and recorded runs.
* **Template:** `pr-review-autofix` declares `revise: fixer` on its write steps.

Acceptance:

* A `pr-review-autofix` run with one change request writes the revised fix after approval, without
  re-running the reviews, and its history shows the request, the new proposal, and the approval.
* A decision survives a service restart, and a fourth change request for the same target is refused.

**Depends on:** M2.5 (approval checkpoints) and M2.15 (workspace surfaces). Started 2026-12-05 by owner
decision, pausing M2.18 after its first step.

### M2.20 — Local Models

Delivers: REQ-MODEL-06..07, REQ-CLI-06, REQ-UI-32..33 · decision:
[ADR 0020](adr/0020-run-level-model-override.md).

Any template runs on a model served from the person's own machine, without editing it.

* **Local model preset:** a keyless OpenAI-compatible connection for MLX, Ollama, or llama.cpp server, with a
  check that lists the models the server serves.
* **Run-level model override:** one connection and model for every Worker of a run, from the run dialog,
  the API, or `wee run --model`. Recorded with the run, reapplied on resume and re-run, and part of the
  cache key.
* **Worker model choice:** the Worker editor lists a local connection's own models and starts a new Worker
  with no model; each canvas node shows the model its Worker declares.
* **`wee run` reads the workspace's connections**, so a local model works from the terminal too.
* **Guide:** `docs/local-models.md` covers MLX, Ollama, Docker networking, and models that reason before
  answering.
* **Fix found on the way:** an OpenAI-compatible connection received `OPENAI_API_KEY` instead of its own key.

Acceptance:

* A shipped template runs on a local MLX model chosen in the run dialog, at no model cost, and its snapshot
  shows that model.
* The same run works from `wee run --model`.

**Depends on:** M2.9 (connections) and REQ-MODEL-04. Started and delivered 2026-12-05 by owner decision.

### M2.21 — Easy Mode

Delivers: REQ-MODEL-08, REQ-UI-34..36, REQ-CLI-07, REQ-SDK-05.

- Discover common local model servers and choose an installed model from Run.
- Persist model edits and show the model selected for the next run and used by recorded runs.
- Warn when a small model may struggle with review or multi-step analysis.
- Use readable document and run tabs, ship four read-only starters plus PR Review Autofix as an advanced
  template, and simplify the public guides.

**Depends on:** M2.20. Started on 2026-12-05 at the owner's request. The starter catalog supersedes M2.17's proposed six-template gallery.

---

## Dependency Overview

```text
Phase 1:
M1.0 → M1.1 → M1.2 → M1.3 → M1.4 → M1.5 → M1.6 → M1.7 → M1.8 → M1.9 → M1.10
                                            │
                                            └── (freeze) → M1.11 → M1.12 → M1.13 → M1.14 → M1.15 → M1.16 → M1.17

Phase 2 (main line):
M2.0 → M2.1 → M2.2 → M2.3 → M2.4 → M2.5 → M2.6 → M2.7 → M2.8

Experience track (branches after M2.2/M2.3; pull-forward vs M2.4–M2.8):
M2.3 ┬→ M2.9  (Connections)
     └→ M2.10 (Shell / Visual System) ┬→ M2.11 (Notifications)
                                       └→ M2.12 (Model Transparency & Template Demo) → M2.13 (Flagship Public Proof)

Model routing track (branches after M2.13; pulled forward ahead of M2.7):
M2.13 → M2.14 (Model Routing & Evaluation)
M2.13 → M2.15 (Visual Identity & Guided UX)
M2.14 + M2.15 → M2.16 (Workspace Watches & Evaluation Jobs)
M2.14 → M2.17 (Routing-Ready Template Catalog)
M2.15 → M2.18 (Workflow Library & Guided Product)
M2.5 + M2.15 → M2.19 (Human Review Checkpoints)
M2.9 → M2.20 (Local Models)
```

---

## Standing Rules (both phases)

1. **Core never depends on the Interface or managed hosting.** Every Phase 2 capability must work locally or self-hosted first.
2. **No feature ships without events.** If it doesn't emit events, it isn't observable, and it doesn't merge.
3. **No definition ships without a version and a hash.**
4. **Every milestone ends with a runnable example**, not a document.
5. **Non-goals stay non-goals** unless a paying user forces the conversation: chat UI, RAG, vector DBs, marketplace, fine-tuning, autonomous long-running loops, model hosting (the binding list lives in [CONSTITUTION.md](CONSTITUTION.md)).
