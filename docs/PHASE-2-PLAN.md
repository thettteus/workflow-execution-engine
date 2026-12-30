# Execution Plan — Workflow Execution Engine (Phase 2 / Local-First Product)

> **Historical plan.** The current delivery scope is maintained in the public
> [WEE development roadmap](ROADMAP.md). This file preserves the Phase 2
> requirements, decisions, and verification history; it is not the active task list.

> The **how** layer for Phase 2. Laws: [CONSTITUTION.md](CONSTITUTION.md). Sequencing:
> [ROADMAP.md](ROADMAP.md). Phase 1 history remains in [EXECUTION.md](EXECUTION.md). Phase 2 starts only
> after the owner explicitly closes or supersedes the remaining Phase 1 release gates.

## 0. How to use this document

This is the historical playbook for turning WEE from a capable MVP into a local/self-hosted product developers
want to use weekly. Use the public roadmap for current priorities and deadlines.

Rules:

1. Work milestone by milestone. Do not start the next milestone until the current acceptance criteria are
   verified or the owner explicitly changes scope.
2. Keep the local/self-hosted path first. Managed hosting is planning-only until M2.8.
3. Every milestone ends with a runnable example or reproducible product walkthrough.
4. Commit by logical unit of work. Prefix milestone-scoped commits `M2.X: <summary>`; incidental fixes use
   conventional prefixes like `fix:` or `docs:`.
5. If a milestone changes runtime semantics, event semantics, persistence, or safety boundaries, write an
   ADR before implementation.
6. For every owner-requested product/code change, check this playbook before editing code. If the request is
   not covered by the current milestone's goal/tasks/acceptance criteria, propose the exact plan addition
   (or classify it as a narrow bugfix/chore against an already-delivered item) and wait for the owner's
   scope decision before implementation.
7. Update this file as work lands: check tasks, record verification commands, and keep `## Status` current.

## Historical status

The milestone notes below record decisions and implementation history. They may mention milestones that were
active at the time but are no longer the current delivery priority. See [ROADMAP.md](ROADMAP.md) and
[PRODUCT-PLAN.md](PRODUCT-PLAN.md) for the current sequence.

- **M2.14 delivered** (2026-12-09, owner decision). The owner accepted the 19-PR proof and confirmed the
  billing check. E1 followed and was delivered on 2026-12-20; see the public roadmap.

- **M2.14 was reactivated** (2026-12-06, owner decision): Model Routing & Evaluation. The plan called for the evaluator
  and `wee eval`, proven with a fake provider and a local model at no cost before any paid call; the proof
  spends at most US$ 0.50 in total. Branch `m2.14-eval`, stacked on `m2.18-presentation-pass`. E0.1
  (the external SDK consumer) was verified on 2026-12-09, followed by the local-model proof.

- **M2.21 was proposed** (2026-12-05, owner decision): Easy Mode. Its notes remain below as historical
  context; it is not part of the current delivery scope.

- **M2.15 is active** (started 2026-12-04, owner decision): Visual Identity & Guided UX. Refine the existing
  workspace around choosing a template, preparing a run, and finding results. Implementation and container
  recreation proof are in place. Desktop/mobile browser acceptance and live provider output review remain.
- **M2.20 is delivered** (2026-12-05, owner decision): Local Models. A local OpenAI-compatible model
  server (MLX, Ollama, llama.cpp) is a keyless connection, and any run can name one model for all its
  Workers ([ADR 0020](adr/0020-run-level-model-override.md)). Proven against a local MLX server from the UI
  and from `wee run`.
- **M2.19 is active** (started 2026-12-05, owner decision): Human Review Checkpoints. A paused run offers
  approve, request changes, or reject, and keeps every decision in its history
  ([ADR 0019](adr/0019-request-changes-at-approval-checkpoints.md)). Request changes re-runs only the Worker
  that produced the proposal. Delivered and verified except the proof: a real `pr-review-autofix` run
  with one change request, which needs the owner's model key.
- **M2.23 is delivered** (2026-12-28, owner approval): An Assistant That Looks First. M2.25 is active and M2.24 follows it.
- **M2.22 is delivered** (2026-12-26, owner approval): From Failure to Fix.
- **M2.18 is delivered** (2026-12-25, owner approval): Workflow Library & Guided Product. The owner cut its scope
  on 2026-12-23: the recorded demo, the action-driven tour, step test runs and the tool listing moved to the
  [backlog](PRODUCT-PLAN.md#14-implementation-backlog) as UX1.2 to UX1.4, with no scheduled milestone.
  The recorded demo is now part of M2.25.
- **M2.17 is delivered** (2026-12-22, owner approval), limited to GitHub issue triage.
- **M2.17 and M2.18 are planned** (2026-12-05, owner decision): M2.17 covers routing-ready templates. M2.21 sets the
  shipped starter catalog at four. M2.18 adds a persisted workflow library, an action-driven
  tour, a recorded demo without credentials, CLI/SDK references in the product, and a presentation pass.
  The owner set the order on 2026-12-05: M2.18 first, then M2.14 → M2.16 → M2.17.
- **M2.16 is planned** (2026-12-05): Workspace Watches & Evaluation Jobs gives the workspace surfaces
  marked "Planned" (branch watches on Inputs, evaluation runs and saved reports) a real backend. Branch
  watches were pulled forward on 2026-12-05 at the owner's request and are delivered; evaluation jobs and
  choosing a watch from run preparation remain for when M2.14 and M2.15 close.
- **M2.14** (2026-12-04, owner decision): Model Routing & Evaluation, pulled forward
  ahead of M2.7. Scope is written ([routing spec](spec/routing.md), [ADR 0018](adr/0018-model-cascade.md));
  implementation proceeds duration allowance → cascade → evaluation → dataset → CLI → watcher → proof → docs,
  one reviewed commit each. Done: duration allowance (2026-12-03), cascade (2026-12-04). Next: evaluation.
- **M2.13 is complete** (2026-07-23). `pr-review-autofix@1.1.1` reviewed
  [go-chi/chi PR #1142](https://github.com/go-chi/chi/pull/1142) with a real OpenAI key and cache disabled,
  paused separately before write/test/stage/commit, passed `go test ./...`, and created local commit
  `40756ed43a6335142ef15bfa428b3cb1416e93ea` in a clean disposable clone. Execution
  `pr-review-autofix-20260723T172016-1d0337` recorded 35,142 tokens and `$0.06903295`; no upstream write was
  authorized, so the proof stopped at the local commit and its persisted UI was left ready for the
  owner-requested video capture. Real-run hardening also closed ordered-fallback review, raw-JSON/full-file
  generation, verifier precision, and the missing `fixer -> apply-fix` data edge. Full Go/UI verification
  is recorded under M2.13 below. `M2.7 — Team Self-Hosted` remains the next sequential main-line milestone.
- **M2.6 is complete** (2026-07-22): Self-hosted packaging is implemented and mechanically verified. The
  binary now has a zero-config `wee cli` entrypoint with Lip Gloss terminal output, plus a
  `wee backup create|restore` workspace backup path; `wee serve --ui-dir` can host the built UI from the
  same process as the API/WebSocket control plane; `Dockerfile` and `compose.yaml` define a persistent
  single-service deployment with separate data and workflow volumes; README, quickstart, examples, CLI
  reference, and `docs/self-hosted.md` document install, run, stop/restart persistence, backup/restore, and
  upgrades. Verified with `wee cli`, `go test ./...`, `go test ./... -race`, `go vet ./...`,
  `go build -o /tmp/wee-m2.6 ./cli`, `pnpm --dir ui typecheck`, `pnpm --dir ui test`,
  `pnpm --dir ui lint`, `pnpm --dir ui build`, `docker compose -f compose.yaml config`, and
  `docker build -t wee:m2.6-check .`. Next sequential milestone: **M2.7 — Team Self-Hosted**.
- **M2.10 is complete** (2026-07-22, owner accepted): The UI now has semantic design
  tokens with light/dark theme resolution and an explicit toolbar toggle; shared status/signal mapping;
  themed canvas grid, non-overlapping node placement, and relayout; workspace document tabs with dirty
  state and guarded close; an expanded command palette; long-text canonical modal editing; KPI-first
  metrics; first-run/help surfaces; and focused coverage for status, tabs, palette actions, modal edit
  round-trip, and 200-node relayout. Mechanically verified with UI lint/typecheck/test/build below; manual
  visual/live acceptance recorded by the owner.
- **M2.9 is implemented pending live walkthrough** (2026-07-22): Connections now persist as non-secret
  reference bundles in workspace settings; provider connections bind to the existing provider registry
  (Kimi/Moonshot as an OpenAI-compatible provider id, no new provider package); source connections are
  consumed by generic tool inputs via `${connection:id.field}` placeholders; runs record connection
  references in the frozen snapshot and never secret values; the settings UI has an add-connection preset
  surface plus set/unset Save/Update/Clear lifecycle and no longer expands fixed `OPENAI_API_KEY` /
  `ANTHROPIC_API_KEY` / source-token rows before a connection is added. Mechanically verified with Go/UI
  tests below. A real paid Kimi/provider run and a live non-GitHub source walkthrough remain the only
  unrecorded acceptance proof if the owner wants live third-party validation before closing M2.9.
- **M2.3 is complete** (2026-07-22): Worker/Contract editing has real inline validation (server + client)
  and legible version-bump/rollback; the gallery now derives cost/tools/write-capable/guided-inputs
  structurally instead of hand-maintained strings; the catalog demonstrates four change-source shapes
  (GitHub-http, local git-diff, generic patch-URL, local file) via three new templates (`refactor-plan`,
  `release-notes`, `dependency-audit`), each verified end-to-end with a real provider key; GitLab MR/
  Bitbucket PR are documented as the same mechanism rather than built against live third-party APIs. Next
  up per ROADMAP.md's dependency graph: **M2.4 — Robust Runtime** (sequential), or the **experience track
  (M2.9–M2.11)** the owner appended 2026-07-21, which also branches after M2.3 and may be pulled forward —
  the owner picks the order.
- M2.2 is complete: `wee serve` is a durable local control plane — completed executions, persisted settings,
  and the cache index survive a restart; a run left in flight by a killed process is reconciled to
  cancelled-and-resumable on startup (never reported as silently running); and start / cancel / resume /
  retry-from-node / reexecute / clear-cache / export-bundle are exposed over the API and the UI
  (RunControls) with a transport-derived progress + liveness readout. Persistence is in-workspace, progress
  adds no event to the frozen catalog, and settings never store a secret value (ADR 0012, REQ-CTRL-01..07,
  NFR-CTRL-01).
- **Transition decision:** M1.16/M1.17 are superseded for now by this Phase 2 plan. Do not tag a public
  release or start managed hosting work until the local/self-hosted product quality gates here pass.
- **Experience track added (2026-07-21, owner decision):** M2.9 (Connections & Configuration Experience),
  M2.10 (Professional Shell & Visual System), and M2.11 (Notifications & Alerts) were appended with their
  specs ([connections](spec/connections.md), [notifications](spec/notifications.md), ui REQ-UI-07..16) and
  ADRs ([0013](adr/0013-connections-model.md), [0014](adr/0014-notifications-model.md),
  [0015](adr/0015-ui-shell-and-visual-system.md)) written up front. They branch after M2.2/M2.3 and may be
  pulled forward ahead of M2.4–M2.8 — the owner sets the exact order before any of them starts. The current
  milestone is unchanged: **M2.3**.

---

## M2.0 — UX Reset

**Goal:** remove the remaining boilerplate feeling and make the local product feel like a focused developer
tool.

**Depends on:** explicit owner decision to enter Phase 2.

Tasks:

- [x] Audit the current UI routes, tabs, panels, components, and examples; delete or hide unused product
      surfaces.
- [x] Redesign the application shell around the real workflow: choose template/import, configure, run,
      inspect, retry/replay, export.
- [x] Rework node cards so status, failure cause, cost/tokens, cache state, and primary output preview are
      visible without expanding raw data.
- [x] Rework Inspector layout: output first, then inputs/context/contract/events/debug.
- [x] Rework Timeline/Logs/Metrics/History into a coherent observability area with stable sizing.
- [x] Add empty, loading, failed, cancelled, rate-limited, budget-exceeded, and no-provider states.
- [x] Validate responsive desktop and mobile layouts with screenshots.

Acceptance:

- [x] A first-time user can import a practical workflow, configure inputs/provider/budget, run, inspect, and
      replay without editing YAML.
- [x] No primary product surface shows unbounded raw JSON by default.
- [x] Screenshots show no overlapping controls or unreadable primary text.
- [x] Verification recorded here: `pnpm --dir ui lint`; `pnpm --dir ui typecheck`; `pnpm --dir ui test`
      (171 tests); `pnpm --dir ui build`; Chrome headless screenshots at 1440x900 and 390x844 after the
      Inspector overflow fix. Build still reports the known Shiki/wasm chunk-size warning.

---

## M2.1 — Output & Observability

**Goal:** make results, cost, reuse, and failure causes immediately understandable.

**Depends on:** M2.0.

Tasks:

- [x] Build or refine semantic viewers for code, diff, markdown/report, JSON tree, HTTP response, test
      result, metrics, and risk/analysis artifacts.
- [x] Add code viewer controls: language detection, copy/download, wrapping, bounded height, and syntax
      highlighting.
- [x] Add charts for per-node cost, tokens, duration, cache hits, retries, failures, contract violations,
      and savings attribution.
- [x] Make replay/divergence visible as a comparison, not a raw event dump.
- [x] Keep raw payloads available behind explicit debug disclosure.
- [x] Add tests for viewer selection, bounded rendering, and chart data derivation.

Acceptance:

- [x] A user can answer "what happened, what did it cost, what was reused, and why did this node fail?"
      from the UI in under one minute.
- [x] Large artifacts stay readable and bounded.
- [x] Verification recorded here: `pnpm --dir ui lint`; `pnpm --dir ui typecheck`; `pnpm --dir ui test`
      (172 tests); `pnpm --dir ui build`. Build still reports the known Shiki/wasm chunk-size warning.

---

## M2.2 — Local Control Plane

**Goal:** make `wee serve` a durable local service, not a fragile demo server.

**Depends on:** M2.1.

**Requirements:** REQ-CTRL-01..07, NFR-CTRL-01 ([spec/control-plane.md](spec/control-plane.md)).
**Decision:** [ADR 0012](adr/0012-local-control-plane.md) — in-workspace persistence, in-memory run
registry reconciled from disk on restart, run controls as thin surface over existing core capabilities,
non-secret settings, transport-derived progress.

Tasks:

- [x] Define local service persistence: config directory, data directory, execution index, artifact store,
      cache index, settings, and workflow catalog. (In-workspace `.workflow/` — ADR 0012; `settings.json`
      and per-execution `runparams.json` added; executions/artifacts/cache reuse their existing homes; the
      execution index and workflow catalog are derived views, not new stores. No OS config/data-dir split —
      that stays M2.6.)
- [x] Persist settings reliably: provider references/base URLs, default budgets, cache mode, workspace root,
      and template paths. (`core/settings`, atomic temp-then-rename; secret keys stay env-var *references*,
      never values — PRIN-10.)
- [x] Add run controls: start, cancel, retry failed, retry from node, resume, replay, clear cache, export
      execution bundle. (Server-owned run registry + `engine.ResumeFrom`, `cache.Delete`,
      `replay.ExportBundle`; audit-replay is the existing `GET /api/executions/{id}`, re-execution is
      `POST .../reexecute`.)
- [x] Surface long-running execution heartbeats/progress. (Transport-derived: `GET .../progress` +
      RunControls' progress bar and "idle Ns" liveness, folded from the event stream — no persisted
      heartbeat event, owner decision 2026-07-21.)
- [x] Ensure service restart preserves completed executions, resumable state, settings, and cache.
      (`Server.Reconcile()` at serve startup settles interrupted runs to cancelled-and-resumable.)
- [x] Add API and UI tests for retry/resume/cancel/replay flows.
- [x] Multi-execution run tabs: watching or loading a second execution opens it in its own tab
      (`RunTabs.tsx`, `liveStore.ts`) instead of tearing down the first — each tab keeps its own live
      stream, connection state, and audit; switching tabs never stops another tab's stream.
- [x] Settings modal per-field save/clear feedback: each secret field and the durable-settings form report
      saving/saved/failed/cleared/unsaved-changes inline, and the first-save vs. already-set button reads
      Save vs. Replace (REQ-CTRL-05 surfaced; M2.9/REQ-CONN-04 later renames this to Update).

Acceptance:

- [x] Killing and restarting `wee serve` does not lose completed executions, settings, cache index, or
      pending resumable state.
- [x] Retrying a failed node does not repeat completed upstream work or pay for cached nodes again.
- [x] Verification recorded here: `go test ./... -race` (all green — incl. `core/settings`, the
      `core/server` control-plane suite, `engine.TestResumeFromReexecutesNodeAndDownstream`,
      `replay.TestExportBundleContainsSnapshotEventsArtifacts`, `cache.TestDeleteRemovesOnlyNamedKeys`);
      `gofmt`/`go vet` clean on changed files; `pnpm --dir ui lint`; `pnpm --dir ui typecheck`;
      `pnpm --dir ui test` (194 tests, up from 192 with the run-tabs and settings-feedback additions);
      `pnpm --dir ui build` (known Shiki/wasm chunk-size warning only).
      Runnable walkthrough against the real `wee serve` binary: started serve, ran a tool-only workflow to
      `succeeded`, persisted settings, started a second run and hard-killed serve (`kill -9`) mid-run, then
      restarted. After restart — the completed run is still `succeeded`; settings round-trip intact with
      only the env-var NAME on disk (no key value); the interrupted run reconciled to
      `cancelled` / `running:false` (still resumable); `GET .../bundle` returned a valid tar (snapshot +
      events + artifact).

Scope notes (disclosed):

- Per-run budget/cache in the UI are edited as persisted **defaults** in Settings (the server applies them
  via request > settings > default precedence). The raw per-run override fields exist on `POST /api/run`
  for API callers; a dedicated per-run override widget in the run flow was not added.
- The `progress` endpoint's `runningNodes` still lists a node that started but never finished even for a
  reconciled run; the authoritative liveness signal is `running:false` (registry membership), which the UI
  uses to decide control visibility.

---

## M2.3 — Workflow Authoring & Practical Examples

**Goal:** make workflows easier to author and ship examples that feel like real developer jobs.

**Depends on:** M2.2.

Tasks:

- [x] Improve Workflow/Worker/Contract editing with inline validation, version-bump guidance, schema-aware
      fields, and safe rollback. (Server: `handleSaveWorker` now calls `validate.Validate(KindWorker,...)` +
      `validate.CompileSchema` before writing, rejecting an invalid Worker before it reaches disk. Client:
      `WorkerEditor.tsx` reuses the already-installed `@rjsf/validator-ajv8` — no new dependency — for the
      same two-check split, live and debounced, informational only; the server is the enforcement gate. The
      existing M1.8 auto-bump-never-overwrite versioning is now legible: a hint names the exact version Save
      will create, and the version picker shows an objective snippet per version so rollback is informed.
      Visual JSON-Schema-builder UI for `outputSchema` stays out of scope — "schema-aware" means
      validated-against-schema, not a schema-construction UI.)
- [x] Expand practical templates: Change/Diff Review, Test Generator, Change Risk, Bug Investigation,
      Release Notes, Refactor Plan, Dependency Audit. (First four already existed; added `refactor-plan`,
      `release-notes`, `dependency-audit` — each read-only, each a new change-source shape, each verified
      end-to-end with a real provider key.)
- [x] Add guided inputs, expected cost, expected runtime, required tools, and read-only/mutating labels to
      every published template. (`core/registry.DeriveTemplateFacts` derives Tools/WriteCapable/cost/
      duration/Inputs from the canonical Workflow — never a hand-maintained manifest; surfaced in
      `GET /api/templates`, `TemplateGallery.tsx`'s card, and `wee export`'s CLI output, so a CLI-only user
      gets the same declaration.)
- [x] Keep change-source logic out of Core: GitHub PR, GitLab MR, Bitbucket PR, public patch/diff URL,
      local `git diff`, and local file inputs must be represented through generic workflow/tool
      configuration. (Four shapes built concretely — GitHub-http (pre-existing `pr-review`/`change-risk`/
      `test-generator`), local `git diff` (`refactor-plan`), generic public patch/diff URL, no `urlRewrite`
      (`release-notes`), local filesystem read (`dependency-audit`). GitLab MR / Bitbucket PR are
      documented in `examples/README.md` as the same `http` + `urlRewrite` + allowlist mechanism
      `pr-review` already proves, not built as separate live-API templates — a disclosed decision to avoid
      an unverified third-party dependency, PRIN-07 — rather than silently left undemonstrated.)
- [x] Ensure public-remote workflows work without cloning when they only need public HTTP data, and local
      repository workflows work without any forge account. (`pr-review`/`change-risk`/`test-generator`/
      `release-notes` need no clone; `refactor-plan`/`dependency-audit` need no forge account — the `git`
      tool has no push/clone at all.)
- [x] Update example READMEs with intended output, budget profile, and cache/replay behavior. (All three
      new templates' READMEs state this at authoring time; the three existing gallery READMEs
      (`pr-review`/`test-generator`/`change-risk`) retrofitted with the explicit $/token/second figures,
      cross-checked against each `workflow.yaml`'s actual `budget` block.)

Acceptance:

- [x] A new practical example can be authored, validated, imported, run, replayed, and exported without
      hand-editing generated UI state.
- [x] Published templates avoid surprise spend and declare whether they can write before a user starts them.
- [x] The published catalog demonstrates at least two change-source shapes, one of which is not GitHub.
- [x] Verification recorded here: `go test ./... -race` all green throughout (incl. new
      `core/registry.TestDeriveTemplateFacts*` covering the WriteCapable allowlist-polarity classifier and
      the JSON-null-vs-empty-array regression it needed; `core/server`'s new `TestSaveWorkerRejectsSchema
      InvalidWorker`/`TestSaveWorkerRejectsUncompilableOutputSchema`; `examples`' new per-template shape-lock
      tests plus the rewritten `TestPublishedTemplateCatalogIsReadOnly`, which decodes every `.tar` and
      asserts `WriteCapable == false` structurally instead of a hardcoded filename list); `gofmt`/`go vet`
      clean on changed files (golangci-lint itself can't run in this environment — v1.55.2 built against
      Go 1.22 can't read Go 1.26's export data for the standard library, a pre-existing environment
      mismatch unrelated to this milestone). `pnpm --dir ui lint`; `pnpm --dir ui typecheck`; `pnpm --dir ui
      test` (199 tests, up from 194 at M2.2's close — incl. `WorkerEditor.test.tsx`'s new live-validation/
      version-legibility cases and `TemplateGallery.test.tsx`'s new badge/cost/tools/inputs and
      null-drift-defense cases); `pnpm --dir ui build` (known Shiki/wasm chunk-size warning only).
      Manually verified end to end against a real provider key: `refactor-plan` against this repo's own
      uncommitted diff ($0.0004, a bounded 5-step plan); `release-notes` against a real public GitHub
      `.diff` URL ($0.0001, a correct one-line summary for a trivial diff, no invented content);
      `dependency-audit` against this repo's own `go.mod` ($0.0002, three grounded findings, no fabricated
      CVEs). Ran a real `wee serve` and hit `GET /api/templates` directly — caught a real bug live
      (`DeriveTemplateFacts` leaving `Tools`/`Inputs` as nil slices, marshaling to JSON `null` instead of
      `[]`, which `TemplateGallery.tsx`'s `.length` checks would have thrown on) and fixed it at the source
      with a regression test. Replayed `refactor-plan`'s recorded execution at zero cost
      (`wee replay <id>`), confirming per-node cost/tokens/artifact hashes round-trip from the log.

---

## M2.4 — Robust Runtime

**Goal:** make common failures diagnosable, bounded, and recoverable.

**Depends on:** M2.3.

Tasks:

- [x] Define structured error taxonomy across engine, tools, providers, validation, budget, cache, and UI.
- [x] Harden provider behavior: 429/5xx retry policy, Retry-After support, timeout controls, partial-output
      handling, and provider diagnostics.
- [x] Audit cancellation and resume across model calls, tool calls, cache hits, and event persistence.
- [x] Add artifact limits: quotas, large output streaming, truncation summaries, retention controls, and
      garbage collection.
- [x] Harden secrets handling: env/keychain references and automated scans across events, artifacts, cache,
      exports, and error paths.
- [x] Add soak/stress tests for long graphs and long-running executions.

Acceptance:

- [x] Rate limits, missing files, provider config errors, contract violations, timeouts, and budget limits
      point to the exact node and likely fix.
- [x] Soak/stress tests show no leaks or unbounded storage growth.
- [x] Verification recorded here: `go test ./...`; `go test ./... -race`; `go vet ./...` all green.
      Focused coverage added/updated: `diagnostic.TestWrapPreservesCauseAndPayload`,
      `engine.TestRetryOnTransientError`, `engine.TestArtifactLimitFailureNamesNodeAndLikelyFix`,
      `engine.TestCacheHitWithMissingArtifactEmitsDiagnosticMiss`,
      `engine.TestLongGraphStressBoundedEventsAndArtifacts`,
      `store.TestPutRejectsArtifactOverLimitWithSummary`, `store.TestPutRejectsStoreQuota`,
      `store.TestGarbageCollectRemovesUnreferencedArtifacts`,
      `openai.TestRetryAfterHTTPDate`, `anthropic.TestRetryAfterHTTPDate`,
      `openai.TestOversizedSuccessResponseIsRejectedAsPartialOutput`,
      `anthropic.TestOversizedSuccessResponseIsRejectedAsPartialOutput`,
      `security.TestScanFilesForSecretsFindsForbiddenBytes`, and the updated
      `openai.TestNoKeyMaterialInExecutionRecord` bundle/disk scan. `golangci-lint run` was attempted and
      is still blocked by the known local typecheck/toolchain mismatch (same environment class as earlier
      Phase 1/2 notes), unrelated to the M2.4 changes.

---

## M2.5 — Safe Mutations

**Goal:** let workflows propose repository changes while keeping the human in control by default.

**Depends on:** M2.4.

Tasks:

- [x] Write an ADR for persistent approval checkpoints, event semantics, CLI behavior, and mutating tool
      classification.
- [x] Add runtime pause/resume checkpoints before filesystem writes, terminal mutations, Git mutations, and
      non-GET HTTP calls.
- [x] Build proposed-change UI: formatted diff, affected paths, command/API preview, remaining budget, and
      explicit Approve/Reject.
- [x] Make unattended mutation require explicit run-level opt-in.
- [x] Build Change Auto-Fix path: review, propose patch, test, create branch/commit locally, and optionally
      open a forge PR/MR only through an explicit workflow-defined integration after approval.
- [x] Test normal run, retry, cancellation, resume, stale approval, duplicate approval, and rejection paths.

Acceptance:

- [x] No mutating tool call is emitted before a matching approval event.
- [x] Closing the UI or restarting `wee serve` while approval is pending cannot approve or lose the
      execution.
- [x] Verification recorded here:
  `go test ./...`; `go test ./... -race`; `go vet ./...`; `pnpm --dir ui typecheck`;
  `pnpm --dir ui test -- RunControls live`; `pnpm --dir ui lint`; `pnpm --dir ui build`.

---

## M2.6 — Self-Hosted Packaging

**Goal:** make installation, operation, backup, and upgrade boring.

**Depends on:** M2.5.

Tasks:

- [x] Polish single-binary commands: `wee cli`, `wee init`, `wee serve`, `wee run`, `wee inspect`,
      `wee replay`, `wee cache`, `wee backup`.
- [x] Add zero-config `wee cli` entrypoint: one command, no provider key, Lip Gloss human output, temporary
      workflow/workspace by default, `--keep` for inspection/replay.
- [x] Add Docker image and Docker Compose path for self-hosted operation.
- [x] Define config/data directories, migrations, backup/restore, and upgrade notes.
- [x] Improve CLI progress, help text, stable `--json`, and actionable errors.
- [x] Run accessibility and performance passes; keep canvas interactive at 200 nodes.

Acceptance:

- [x] A user can install from release assets or Docker Compose, start the service, run a template,
      stop/restart, and keep history/cache intact.
- [x] README plus one example explain local/self-hosted operation clearly.
- [x] Verification recorded here:
  `wee cli`; `go test ./...`; `go test ./... -race`; `go vet ./...`; `go build -o /tmp/wee-m2.6 ./cli`;
  `pnpm --dir ui typecheck`; `pnpm --dir ui test`; `pnpm --dir ui lint`; `pnpm --dir ui build`;
  `docker compose -f compose.yaml config`; `docker build -t wee:m2.6-check .`.

---

## M2.7 — Team Self-Hosted

**Goal:** make a small team share executions, workflows, cache, and decisions inside its own environment.

**Depends on:** M2.6.

Tasks:

- [ ] Add multi-user self-hosted workspaces with simple auth, CLI API tokens, and local RBAC.
- [ ] Add shared execution history, shared node cache, shared template library, and execution links.
- [ ] Add workflow and execution version comparison: graph diff, contract diff, divergence view.
- [ ] Add team dashboard: recent executions, cost by workflow/member, cache savings, failure trends.
- [ ] Add audit log for run/edit/approve/reject/share/delete actions.

Acceptance:

- [ ] Member A runs a workflow; Member B's run reuses shared cache where keys match and shows saved cost.
- [ ] An execution link answers "what happened and why" for another team member.
- [ ] Verification recorded here:

---

## M2.8 — Managed Runtime Readiness

**Goal:** prepare hosted operation as a business decision without changing the product architecture.

**Depends on:** M2.7.

Tasks:

- [ ] Write managed-runtime architecture plan: control plane, runners, isolation, key management, retention,
      and billing hooks.
- [ ] Define security baseline: dependency scanning, backups, restore drill, data deletion, incident
      runbook, pen-test plan.
- [ ] Draft pricing/onboarding around the local-first value loop.
- [ ] Identify one case-study target with real workflow, cache savings, and review-time savings.
- [ ] Define public API stability and v1.0.0 release criteria.

Acceptance:

- [ ] A small team uses the self-hosted product weekly on real work with shared cache savings visible.
- [ ] Managed runtime can start without changing the product architecture.
- [ ] Verification recorded here:

---

## Experience track (M2.9–M2.13)

> Added 2026-07-21 (owner decision). This track makes the local product **inevitable to notice and useful on
> sight** for a developer, SM, PO, PM, or CTO. It **branches after M2.2/M2.3** and may be pulled forward
> ahead of M2.4–M2.8 (see the ROADMAP dependency graph). Specs and ADRs were written before implementation
> per the Phase 2 rule: [connections](spec/connections.md), [notifications](spec/notifications.md),
> [ui](spec/ui.md) (REQ-UI-07..16 + NFR-UI-01..02); [ADR 0013](adr/0013-connections-model.md),
> [ADR 0014](adr/0014-notifications-model.md), [ADR 0015](adr/0015-ui-shell-and-visual-system.md).
>
> M2.12 (Model Transparency & Template Demo) and M2.13 (Flagship Public Proof) were added 2026-07-22 (owner
> decision) on the same track, branching after M2.10. M2.12 adds per-node model/deterministic transparency and
> publishes the `pr-review-autofix` template; M2.13 performs the real public-repository proof. M2.12's spec IDs
> (REQ-UI-17..19, REQ-WORKER-08) and [ADR 0017](adr/0017-worker-description-field.md) were written before
> implementation per the same rule.

## M2.9 — Connections & Configuration Experience

**Goal:** replace the hardcoded provider/field list with a **Connections** model — add any provider
(including Kimi) and any change source (including non-GitHub) as non-secret reference bundles, with an
unambiguous secret lifecycle, while keeping forges out of Core.

**Depends on:** M2.3.

**Requirements:** REQ-CONN-01..06, NFR-CONN-01, REQ-UI-16 ([spec/connections.md](spec/connections.md),
[spec/ui.md](spec/ui.md)). **Decision:** [ADR 0013](adr/0013-connections-model.md).

Tasks:

- [x] Define the Connection record in `core/settings` (id, label, kind, endpoint/base-URL fields, non-secret
      defaults, secret env/keychain **reference**); persist in `.workflow/settings.json` temp-then-rename
      (NFR-CTRL-01).
- [x] Provider connections bound to the existing `Provider` registry (REQ-MODEL-01); ship Kimi/Moonshot as an
      OpenAI-compatible base-URL preset (REQ-MODEL-04) — **no new provider package**.
- [x] Source connections (GitHub, GitLab, Bitbucket, local repo path, public patch/diff URL) as references
      consumed by the generic HTTP/git/filesystem tools; add an import-boundary test asserting **no
      forge-named package under `core/`**.
- [x] Build the "add connection" surface with presets (base URL, token header shape, typical scopes) as
      client metadata only.
- [x] Secret lifecycle in the settings/connections UI: set/unset badge, **Save** on first set, **Update**
      once set, **Clear**; never read a stored value back into a field/DOM/log. The old always-expanded
      runtime-env list is gone; secret controls now appear only inside configured Connections, and
      workspace root moved to Runtime defaults as non-secret settings.
- [x] Resolve connections by id at run start; record **references** (never secrets) in the frozen snapshot
      (REQ-EVENT-04).
- [x] API + UI tests for add/edit/remove, provider+source resolution, and the never-persist-secret guarantee
      (grep-of-written-files, in the style of `openai.TestNoKeyMaterialInExecutionRecord`).

Acceptance:

- [ ] A user adds a new model provider (including Kimi) and a non-GitHub source without editing code, and
      runs a workflow against each. (Mechanical path verified; live third-party walkthrough not run in this
      session.)
- [x] No secret value reaches settings/snapshot/events/export/logs or the DOM; `core/` contains no
      forge-named package.
- [x] Verification recorded here: `go test ./...`; `go test ./... -race`; `pnpm --dir ui lint`;
      `pnpm --dir ui typecheck`; `pnpm --dir ui test` (200 tests); `pnpm --dir ui build` (known large
      Shiki/wasm chunk warning only). Follow-up UI cleanup verified with `pnpm --dir ui lint`;
      `pnpm --dir ui typecheck`; `pnpm --dir ui test -- SettingsModal`. Not yet run in this pass: a live
      provider/source walkthrough.

## M2.10 — Professional Shell & Visual System

**Goal:** turn the functional interface into a themeable, guided, information-dense, accessible professional
shell that clears the "inevitable / CTO-grade" bar — expressive but disciplined.

**Depends on:** M2.3 (coordinates with M2.9's settings surface).

**Requirements:** REQ-UI-07..15, NFR-UI-01, NFR-UI-02 ([spec/ui.md](spec/ui.md)). **Decision:**
[ADR 0015](adr/0015-ui-shell-and-visual-system.md).

Tasks:

- [x] Introduce the semantic design-token layer (color, elevation, radius, motion, spacing) and light/dark
      themes (system preference + explicit toggle); migrate hardcoded hex and inline neutrals to tokens.
- [x] Apply the amended visual language (expressive, disciplined) within the ADR 0015 guardrails; define the
      elevation/gradient/motion scales.
- [x] Centralize the status/signal system into one module (color + icon + label); replace the ~5 duplicated
      status→color maps.
- [x] Rework the canvas surface (themed dot/grid), fix palette-added-node placement (no overlap), add an
      explicit re-layout action.
- [x] Add multi-document workspace tabs + "+", per-tab unsaved-edit indicator, safe close for
      unsaved/running documents — reconciled with the existing execution/run tabs.
- [x] Enrich the command palette (icons, shortcut hints, contextual run/cancel/settings/templates/theme/add-
      connection/jump-to-node) as the interaction spine.
- [x] Add the expand-to-modal markdown editor for long-text fields, editing the **canonical value** so
      round-trip content hashes stay byte-stable (REQ-UI-01 preserved).
- [x] Build the dashboard-style KPI/observability surface (primary figures prominent, detail behind
      progressive disclosure, bounded).
- [x] Build guided first-run onboarding (empty → first successful run) and keep concept explainers reachable
      in context.
- [x] Add in-app docs/help access, versioned to the running binary.
- [x] Refine Settings/Connections into category accordions instead of one global add-connection select:
      Model providers and Change sources in M2.10, with a Notifications accordion reserved for M2.11.
- [x] Accessibility pass (WCAG 2.1 AA) and performance budget (200-node canvas, dense-surface
      responsiveness); confirm no silent telemetry.
- [x] Tests: token/theme application, status-module single-source, tab state, palette actions, round-trip
      after modal edit, a11y checks.

Acceptance:

- [x] A first-time user reaches a first successful run from an empty workspace guided by the UI, in light or
      dark theme, fully by keyboard.
- [x] Status is legible to a color-blind user; the canvas stays interactive at 200 nodes; screenshots read
      as a professional developer tool.
- [x] Verification recorded here: `pnpm --dir ui lint`; `pnpm --dir ui typecheck`; `pnpm --dir ui test`
      (207 tests, up from 199 at M2.3 close and 206 before the 200-node relayout guard);
      `pnpm --dir ui build` (known chunk-size warning only: Shiki/wasm and main bundle). Focused coverage
      includes `status.test.ts`, `store.test.ts`'s workspace-document and 200-node relayout cases,
      `CommandPalette.test.tsx`, and `WorkerEditor.test.tsx`'s canonical modal edit round-trip. Manual
      browser keyboard walkthrough and screenshot acceptance recorded by the owner on 2026-07-22.
      Follow-up Settings category refinement verified with `pnpm --dir ui typecheck` and
      `pnpm --dir ui test -- SettingsModal`.

## M2.11 — Notifications & Alerts

**Goal:** tell the user when a run finishes, fails, or crosses a threshold — configurably — without
polluting the hash-chained log or pulling delivery into Core.

**Depends on:** M2.10 (notification center), M2.2 (event stream).

**Requirements:** REQ-NOTIFY-01..05, NFR-NOTIFY-01 ([spec/notifications.md](spec/notifications.md)).
**Decision:** [ADR 0014](adr/0014-notifications-model.md).

Tasks:

- [x] Shell polish carried forward from M2.10 owner review: Settings connection categories stack vertically
      with category-local add controls; Settings closes with Escape and stays keyboard-friendly; command
      palette selected rows remain legible in dark mode; right Inspector and bottom monitor panels are
      resizable plus icon-only minimizable/maximizable with text only in hover/tooltips.
- [x] Manual authoring polish carried forward from owner review: newly-created nodes can be named, switched
      between Worker/Tool shape, pointed at a Worker ref, edited with Tool input JSON, and opened directly
      into Worker/Contract/model editing even before a Worker file exists; model selection is a provider-
      scoped dropdown (including Kimi/Moonshot and saved model-provider Connections) with existing custom
      values preserved as selectable options, and the Worker model controls keep labels stacked above inputs
      instead of crowded inline. Toolbar actions are grouped by workflow order; icon actions have consistent
      height; the theme toggle is icon-only (sun/moon, one at a time) and Help is an info icon, both with
      accessible labels. Canvas MiniMap and zoom/fit controls follow the same light/dark tokens as the main
      shell. Keyboard authoring now includes Cmd/Ctrl+Z undo, Cmd/Ctrl+W add Worker node, and Cmd/Ctrl+T add
      Tool node.
- [x] Fold notification triggers from the existing event stream — **no new event type**, no writes to
      `events.jsonl`.
- [x] Build the in-app notification center (transient toasts + persistent, dismissible list).
- [x] Add browser/OS notifications (opt-in, permission-gated) for backgrounded tabs, degrading gracefully to
      the in-app center.
- [x] Add configurable rules: per-event-type toggles, threshold rules (cost/duration/on-failure), quiet
      hours — persisted in settings (no secrets).
- [x] Enforce redaction: status/identifiers/metrics only; never artifact content or secret material.
- [x] Keep delivery out of Core; document the webhook/Slack/email path as a future workflow-defined
      integration (an HTTP tool node), never a Core notifier.
- [x] Tests: fold-from-events, rules/quiet-hours, permission fallback, redaction, and catalog-unchanged
      (`domain.TestSchemaDrift`).

Acceptance:

- [x] A user backgrounds a long run and is notified on completion/failure per their rules; quiet hours
      suppress as configured.
- [x] The event catalog and hash chain are unchanged; no off-machine delivery path exists in `core/engine`.
- [x] Verification recorded here: shell-polish subset verified with `pnpm --dir ui typecheck` and
      `pnpm --dir ui test -- SettingsModal CommandPalette Timeline App ResizeHandle` (209 tests in the
      selected Vitest run). Notification implementation verified with `go test ./...`; `pnpm --dir ui lint`;
      `pnpm --dir ui typecheck`; `pnpm --dir ui test` (216 tests); `pnpm --dir ui build` (known chunk-size
      warning only). Follow-up manual-authoring polish verified with `pnpm --dir ui lint`;
      `pnpm --dir ui typecheck`; `pnpm --dir ui test` (225 tests); `pnpm --dir ui build` (known chunk-size
      warning only). Browser/OS delivery is verified against an injectable fake Notification API; a manual
      OS permission walkthrough is the remaining optional live/browser proof.

## M2.12 — Model Transparency & Template Demo

**Goal:** make the real product show, per node, whether it calls a model and which one (name/version/
description + resolved provider/model), and make `pr-review-autofix` available as the polished template used
by the flagship demo.

**Depends on:** M2.10 (shell, Inspector, status module); M2.3 (done).

**Requirements:** REQ-UI-17..19, REQ-WORKER-08 ([spec/ui.md](spec/ui.md), [spec/workers.md](spec/workers.md)).
**Decision:** [ADR 0017](adr/0017-worker-description-field.md).

Tasks:

- [x] Add the optional `description` field to `schemas/worker.schema.json` (not in `required`), the
      `domain.Worker` struct, and the SDK builder; extend round-trip and `domain.TestSchemaDrift` coverage.
      Add a test asserting the Contract compiler never includes `description` in the compiled model input.
- [x] Canvas: encode model-backed (Worker) vs deterministic (Tool) nodes via the centralized status/signal
      module (color + icon + label), reusing NFR-UI-01's color-blind-safe treatment; no new event type.
- [x] Inspector: for a Worker node, surface name/version/description + resolved `provider / model-id`; for a
      Tool node, an explicit "no model" + tool name/version. Resolve the model after connection resolution and
      assert it matches the frozen snapshot (REQ-UI-19).
- [x] Template packaging: publish `examples/pr-review-autofix` as a selectable template for the gallery/import
      path used by the public demo. Preserve the approval checkpoint, write-capable metadata, required
      connection/input hints, and the model-vs-deterministic node descriptions shown in the UI.
- [x] UI tests: canvas model/deterministic encoding, inspector model identity for both node kinds, and the
      resolved-vs-authored model display; template-gallery/import coverage for `pr-review-autofix`.
- [x] Demo readiness: update the example/template README with a five-minute golden path for the public demo:
      import template, configure connections/inputs, run to the approval checkpoint, inspect model vs
      deterministic nodes, and understand write-capable safety before approval.

Acceptance:

- [x] In the UI, model vs deterministic is legible at a glance for pr-review-autofix; one click shows the
      resolved provider/model and the Worker name/version/description.
- [x] The template gallery offers `pr-review-autofix`; importing it creates the workflow needed for the public
      demo with the approval gate and write-capable warning intact.
- [x] The template README/demo script explains what the demo proves, what it does not prove yet, and how to
      reproduce the import/configure/run/approval path.
- [x] Verification recorded here: `go test ./... -race`; `go vet ./...`; `pnpm --dir ui lint`;
      `pnpm --dir ui typecheck`; `pnpm --dir ui test` (233 tests); `pnpm --dir ui build` (known Shiki/wasm
      and main-bundle chunk-size warning only). Focused coverage: `domain.TestSchemaDrift`,
      `serialize.TestRoundTrip/worker`, `contract.TestCompileExcludesWorkerDescription`,
      `replay.TestAuditExposesFrozenConnectionRefs`, `examples.TestFlagshipIsValid`,
      `examples.TestPublishedTemplateCatalogDeclaresMutationSafety`, `App.live.test.tsx`'s canvas-kind case,
      `core/audit.test.ts`, `core/status.test.ts`, `Inspector.test.tsx`, and `TemplateGallery.test.tsx`.

## M2.13 — Flagship Public Proof

**Goal:** use the polished `pr-review-autofix` template from M2.12 on a known, low-risk public issue, run it
through the M2.5 approval checkpoint to a real local commit, and optionally hand off a draft PR with explicit
owner approval.

**Depends on:** M2.12 (template + model transparency); M2.5 + M2.3 (done).

Tasks:

- [x] Target selection: pick a known, low-risk issue in Bitcoin Core or another reputable public repository
      where a small contribution is appropriate. Record the issue/PR target, rationale, and why the change is
      safe to attempt with a disposable clone before running the workflow.
- [x] Real run: run the imported `pr-review-autofix` template against the selected public target with a real
      provider key, exercise the approval checkpoint, approve, and run through the write path until a real
      local `git commit` exists in the disposable clone.
- [x] Evidence bundle: capture the execution id, commit hash, cost/tokens/metrics, selected provider/model,
      screenshots/video stills needed for the flagship demo, and update the example README with real figures.
- [x] Public contribution handoff: if the local commit is suitable, prepare or open a draft PR against the
      public repository only after explicit owner approval; record the PR URL or the reason it was not opened.

Acceptance:

- [x] A recorded real run reviews a real PR, pauses at approval, and on approval applies/tests/commits in a
      throwaway clone, with real metrics and no unapproved write.
- [x] The flagship proof either opens a draft PR for the accepted local commit against the selected public
      repository or records why the contribution stopped at local commit.
- [x] Verification: `go test ./... -race`; `go vet ./...`; `pnpm --dir ui lint`;
      `pnpm --dir ui typecheck`; `pnpm --dir ui test` (33 files / 233 tests);
      `pnpm --dir ui build` (known chunk-size warning only). Real run:
      `pr-review-autofix-20260723T172016-1d0337`, 35,142 tokens, `$0.06903295`, OpenAI
      (`gpt-4o-mini` reviewers/locator; `gpt-4.1` Fixer/verifier), local commit
      `40756ed43a6335142ef15bfa428b3cb1416e93ea`.

---

## M2.14 — Model Routing & Evaluation

**Status:** Delivered on 2026-12-09. The owner accepted closure with the recorded comparison and
confirmed the billing check. Real optional metadata will be verified as the relevant roadmap stages
produce it.

**Goal:** turn model choice from judgement into evidence. Cheaper-first execution with recorded escalation,
counterfactual evaluation of candidate models over recorded inputs, and a labeled routing dataset — without
ever changing a Worker's model behind a human's back. Spec: [routing](spec/routing.md); decision:
[ADR 0018](adr/0018-model-cascade.md).

**Depends on:** M2.13 (recorded flagship executions); M1.4 contract retry; M1.7 replay.

Tasks (each its own reviewed commit):

- [x] Scope: spec `REQ-ROUTE-01..13` + `REQ-BUDGET-04`, ADR 0018, ROADMAP/glossary/event-catalog entries.
- [x] Duration allowance (REQ-BUDGET-04): duration checked before every model attempt, not only at node
      completion; model calls run under `context` deadline = remaining duration; deadline exhaustion is
      `BudgetExceeded` (`dimension: "duration"`), never a transient provider timeout; `remainingDurationMs`
      on `Retry`/`ModelEscalated`; a resumed segment seeds elapsed active time from the log instead of
      restarting the clock. Lands before the cascade commit, since the cascade is what multiplies attempts.
- [x] Cascade (REQ-ROUTE-01..03): `ModelConfig.cascade` in the domain, `worker.schema.json`, SDK;
      validation rejects nested cascades and cascades longer than `contract.maxRetries`; the executor picks
      the tier from the contract-attempt index; `ModelEscalated` added to the catalog and the events schema;
      `provider`/`model` on `WorkerFinished`/`Failure`; schema-drift and round-trip tests; the UI timeline
      renders the new event. Also (owner decision 2026-12-04): a tier editor in the Worker editor; an
      escalation emits `Retry` and then `ModelEscalated`; a tier's missing credential fails at escalation
      time, while every tier's provider is listed as a required connection up front.
- [x] Evaluation (REQ-ROUTE-04..07): `core/eval` rebuilds recorded inputs by hash, runs candidates with no
      cache and no writes to originals, scores Contract + agreement on named JSON paths (Wilson 95%),
      enforces the spend cap, persists the report under the workspace, and names a recommendation.
      Done when these tests pass with a fake provider, at no cost:
  - only successfully finished invocations of the named Worker are evaluated;
  - each candidate receives the recorded input bytes (same hash);
  - executions, the node cache, and Worker definitions hash the same before and after, and `wee replay`
    of an original still reports `integrity: hash chain verified`;
  - 8 agreements out of 10 report 80% with a 95% Wilson interval of 49%–94%;
  - at US$ 0.10 per call and a US$ 0.25 cap, dispatch stops after the third call and the report is
    `partial`, naming how many invocations did not run (the cap is passed by at most one call);
  - the recommendation names the cheapest candidate that meets the thresholds, or none, and no Worker
    definition changes.
      Verified 2026-12-06 by `go test ./core/eval/` (`TestEvaluateRecordedInvocations`,
      `TestSpendCapStopsDispatch`, `TestRecommendationIsAProposal`, `TestWilson`), `go test -race ./...`,
      and `go vet ./...`.
- [x] Dataset (REQ-ROUTE-08): `wee dataset export` from event logs + snapshots + eval reports, hashes only
      unless `--include-content`. Delivered 2026-12-09 with production and counterfactual JSONL rows;
      `eval.TestExportDatasetWritesProductionAndCounterfactualRows` and
      `eval.TestExportDatasetIncludesContentOnlyWhenRequested`.
- [x] CLI (REQ-ROUTE-09): `wee eval`, `wee eval annotate`, and `wee dataset export` over `core/eval`. The
      workspace HTTP surface and SDK annotation entry point use the same core store, with a
      CLI test on a fake provider; `TestCLIReferenceCoversEveryCommandAndFlag` keeps its reference page
      complete. `wee dataset export` delivered 2026-12-09 and is covered by
      `cmd.TestDatasetExportFromTheTerminal`.
      `wee eval` delivered 2026-12-06: `TestEvalFromTheTerminal` (scorecard, kept report, `--json`, exit 2
      at the cap, exit 3 on bad arguments). On a copy of the local workspace it found 2 distinct inputs
      for `reviewer@1.1.0` among 6 successful runs, which is why the proof records new reference runs.
- [x] Report export (REQ-ROUTE-14): `eval.ExportLabeledReport` and `wee eval --annotations --rubric-version
      --labeled-report` write the labeled-cohort report shape the Evaluations workspace reads: candidate
      identity, expected/observed labels, skipped outcomes, cost, latency, and trace IDs. Cases without
      independent annotations are excluded; source content is not exported. Verified by
      `eval.TestExportLabeledReportUsesIndependentAnnotations`,
      `eval.TestExportLabeledReportRejectsMissingIndependentAnnotation`, and
      `cmd.TestEvalLabeledReportFlagsRequireAnAnnotationCohort`. The persisted annotation store,
      `wee eval annotate`, SDK `SaveEvaluationAnnotation`, and UI ground-truth editor now use the same
      source and refresh the labeled report without rerunning a model. Optional split manifest, training
      observations, and routing metadata remain open.
- [x] Watcher (REQ-ROUTE-12). The service now polls GitHub with ETags for `pull_request` and `merge`
      (watched branch) events, dedupes PRs by `(repo, number, head SHA)` in the durable ledger, applies
      draft/bot/docs-only/diff gates, the daily spend cap, and deterministic exploration, and starts runs
      through the same server path as `POST /api/run`. Merge events feed `change-risk` through their
      compare URL; pull requests carry their HTML URL. `wee watch` is the client for list/create/check/
      pause/resume/delete. Verified by the watcher server tests and `go test ./... -race`.
- [x] Reference templates: `pr-review` declares a cheap-first cascade to `gpt-4.1` and its README explains
      escalation; `change-risk` is documented as the merge-watch target and receives the compare URL input.
      The real merge-watch run is recorded below.
- [x] Proof (owner decision 2026-12-06): a real scorecard for the `pr-review` Worker, whose `verdict` is a
      discrete agreement path and whose run costs about a cent on `gpt-4.1`. The recorded
      `pr-review-autofix` executions mostly re-run one pull request. Total spend at most US$ 0.50, and
      nothing is spent until the evaluator and `wee eval` pass for free. The whole experiment lives in
      [`examples/pr-review/proof/`](../examples/pr-review/proof/README.md). The scripts are tracked; a
      proof's sample, workspace, and report live in its own `PROOF_DIR` and are not (owner decision
      2026-12-08, replacing the 2026-12-07 plan to commit the workspace). Steps, in order:
  - [x] Proof kit (owner decision 2026-12-07): `select-prs.sh` picks PRs from `repos.txt` by explicit
        filters and records every exclusion with its reason in `prs.tsv`; `run-reference.sh` records
        the reference runs in the proof's own workspace, prints its plan unless `--yes`, resumes, and
        stops before a run could pass the cap; `check-reference-runs.sh` checks cases, spend, and chains;
        `render-report.sh` writes `REPORT.md` with the scorecard, disagreements, Contract failures,
        agreements, breakdowns by repository and by reference verdict, and the saved ground-truth
        annotations. `wee eval --execution` (repeatable) narrows the cases to named runs and keeps
        the list in the report. Verified 2026-12-07 for free with local models as reference and
        candidate on 4 selected PRs: plan without `--yes`, resume, spend stop, check PASS, rendered
        report; `eval.TestExecutionFilter`.
  - [x] Dry run (US$ 0): `wee eval` over the recorded `pr-review` executions with a local model as the
        candidate. Done when the report is in the workspace, not `partial`, with sample size, Contract
        pass rate, agreement with its interval, and zero cost. Owner: compare one report row with its
        original execution (`wee inspect`): same input, sensible output.
  - [x] Reference runs (at most US$ 0.40): 19 distinct public PRs approved by the owner and run with GPT-4.1.
        `examples/pr-review/proof/check-reference-runs.sh` verified the successful HTTP 200 fetches, aggregate
        spend, and all hash chains. The owner confirmed the provider billing check on 2026-12-09.
  - [x] Reviewer 1.2.0 (owner decision 2026-12-08, before the reference runs): each issue also carries
        its `file` and a verbatim `snippet` of the flagged diff lines, so a reader of the evaluation sees
        the code each model pointed at. `max_tokens` 700 → 1200 for the quoted code; the workflow's
        US$ 0.03 per-run cap is unchanged. The Evaluations results show both full answers per case,
        compare only single-value fields (`verdict`, `score`), and name a failed call with its error.
  - [x] Real evaluation (at most US$ 0.10 actual candidate spend): the owner accepted the recorded
        scorecard with two local Qwen candidates on 2026-12-09. The report is complete and
        includes 19 cases per candidate, agreement intervals, mean cost, and independent verdicts.
  - [x] Figures: every figure recorded here and in the docs cites its report ID. Owner: explain what the
        interval says and why agreement is not correctness.
  - [x] Walkthrough: opened the saved report and followed its recorded input in Chrome. Ran and
        cancelled an evaluation with the local Qwen model, then opened its partial report in Chrome.
        The walkthrough made no hosted model calls.
- [x] Docs: one-screen README entry path, technical overview links, and the English routing concept page
      (`docs/concepts/routing.md`) covering cascade, evaluation, dataset, labels, and watchers.

Recorded proof on 2026-12-09 (`reviewer-20261209T162948-b1d853`):

- The owner selected 19 public PRs across languages. The reference checker found 19 successful runs on
  distinct PRs with fetched diffs, verified all 38 recorded hash chains, and recorded US$0.151114 in
  reference spend. The OpenAI organization Costs API returned HTTP 403 with the available key.
  Billing acceptance is based on the owner's confirmation. The provider amount was not supplied.
- The complete scorecard used `reviewer@1.2.0`, GPT-4.1 as the recorded reference, and Qwen3 1.7B and 4B
  as local candidates on the `verdict` field. The candidate cap was US$0.20 and actual candidate spend
  was US$0. Each candidate attempted 19 cases. The owner accepted this configuration in place of the
  original paid-candidate recipe.
- Qwen3 1.7B passed the Contract in 9/19 cases and matched the reference in 0/19 (95% Wilson interval
  0–16.8%), with 29.9 s mean latency and 162,531 tokens. Qwen3 4B passed in 8/19 and matched in 1/19
  (0.9–24.6%), with 64.1 s mean latency and 175,389 tokens. The lower bounds miss the agreement threshold.
  The intervals quantify uncertainty in agreement with GPT-4.1. Correctness is assessed against the
  saved ground truth, which contains 18 approvals and one comment.
- The PR #150035 spot check linked both candidate rows to the original `approve` artifact
  (`856a5eb3f092…`) and the recorded review context to the fetched diff (`ddbccc77bd1c…`). Replay
  verified the original execution. The report and walkthrough can be regenerated from the
  [proof kit](../examples/pr-review/proof/README.md) without a hosted model call.
- A local `wee serve` smoke check on a copy of the proof workspace served the built UI, the 19-case
  report and annotations, the labeled export, and the recorded execution for PR #150035. Evaluation UI
  tests passed for saved results, source navigation, and the labeled report views.
- The Chrome walkthrough opened the live 19-case scorecard, followed PR #150035 into its recorded run,
  and imported the real labeled export. The header and Dataset view showed 19 cases. The local
  Qwen3 1.7B evaluation `reviewer-20261210T021023-dd81a5` was deliberately cancelled with all three
  candidate calls unrun and US$0 spend. Chrome opened it under Stopped and displayed the partial-results
  warning. The recorded cohort has no split manifest, training telemetry, or routing metadata.
  Those optional views were exercised with fixtures.
- Targeted Go tests passed for cascade escalation, duration allowance, evaluation integrity and
  recommendations, and the watcher. The watcher tests cover PR deduplication, skip gates, and branch
  deduplication across restart with stubbed GitHub responses.
- Live merge-watch proof `change-risk-20261209T235723-0cba1d` used a historical baseline in an isolated
  ledger and polled the real GitHub branch. The compare returned HTTP 200, both GPT-4o-mini steps
  completed for US$0.00345075, and the same head still had one execution after restart. Replay verified
  the hash chain. The [public comparison](https://github.com/octocat/Hello-World/compare/553c2077f0edc3d5dc5d17262f6aa498e69d6f8e...7fd1a60b01f91b314f59955a4e4d4e80d8edf11d)
  and local `workspace/watch-proof-live` ledger identify the run. An initial attempt on another public repository dispatched
  correctly and fetched its compare, then failed the extraction Contract with a context that exceeded
  the token allowance on that call. That attempt cost US$0.00748920. Total recorded proof spend
  including both attempts was US$0.16205395.

Acceptance:

- [x] Cascade escalation is visible in the log with both models and the escalation's cost.
      `TestCascadeEscalatesOnContractViolation` verifies the persisted event payload, and the UI
      event-list test verifies both model names on the timeline.
- [x] `wee eval` persists a scorecard, respects its spend cap, and leaves originals verifiable and the cache
      untouched.
- [x] A report produced by `wee eval` loads in Evaluations, a case traces back to its recorded input,
      and both the partial report and the real labeled report open in the UI. The owner deferred real
      split-manifest, routing, and training evidence to E1, E2, and conditional E3 respectively.
- [x] The recommendation applies nothing.
- [x] `wee watch` starts exactly one run per new PR head and per new watched-branch head, survives a restart
      without re-running, records every gated skip with its rule, and never writes to GitHub.
- [x] A cascade whose tiers each finish inside their provider timeout but together pass `maxDurationMs`
      halts with `BudgetExceeded` (`dimension: "duration"`), not a provider timeout; an approval pause does
      not count toward the allowance and a resume does not restart it. Verified by
      `TestDurationAllowanceSpansContractRetries` with multiple tiers and `TestActiveDurationSkipsPausedTime`.
- [x] Verification: `go test ./... -race`; `go vet ./...`; `make vocab`; UI lint/typecheck/test/build.

---

## M2.15 — Visual Identity & Guided UX

**Goal:** make the existing workspace approachable on first use and easier to scan during repeated use.

**Depends on:** M2.10 (visual system and onboarding), M2.13 (public proof). The owner prioritized this
branch before resuming M2.14.

**Requirements:** REQ-UI-20..25, NFR-UI-01..02 ([UI spec](spec/ui.md)).

Tasks:

- [x] Refine both themes with neutral surfaces, thin dividers, and a yellow accent guided by the owner’s
      visual references. Separate workspace utilities from workflow actions.
- [x] Put template and file entry points on the empty canvas. Explain template requirements and show
      recovery actions when loading fails.
- [x] Guide run preparation, output discovery, and contextual help. Add a home screen, inline tab rename,
      a three-step tour, and Escape dismissal for workspace dialogs.
- [x] Show recorded steps and result data from the selected run. Explain event storage and bundle export.
- [x] Add a frontend evaluation workspace for inspecting a local, versioned report (REQ-UI-25,
      owner-approved frontend slice). Show paired comparisons, case provenance, dataset checks,
      training observations, and recorded-score fallback simulations. The M2.14 evaluator remains a
      separate producer.
- [x] Keep run activity collapsed until an execution starts or the user opens the panel. Keep History
      available while collapsed, including while a run is connecting.
      Open the Inspector on node selection or explicit request and reclaim the canvas when it closes
      (REQ-UI-22, `App.test.tsx` and `App.live.test.tsx`).
- [x] Distinguish measured model usage from deterministic tool timing in the canvas, Inspector, and
      Metrics (REQ-UI-17/18, REQ-BUDGET-03). Covered by `App.live.test.tsx`, `Inspector.test.tsx`,
      and `MetricsPanel.test.tsx`.
- [x] Fix excessive space in the canvas by using dependency-based arrangement for imports and
      existing nodes (REQ-UI-01, NFR-UI-02). Verify parallel lanes, folded chains, undo, and the
      shipped PR Review Autofix graph. Its 21 steps use 1,156 CSS px of width at 100% zoom,
      down from 5,656 CSS px on import.
- [x] Ship template bundles with the sibling `wee.yaml` files their imports require (REQ-UI-05). Verify
      imported workflows, run data, and settings survive container recreation.
- [ ] Walk through the workspace in a desktop and mobile browser with keyboard focus and both themes.
- [ ] Review actual provider-backed outputs from the read-only templates.

Acceptance:

- [ ] From an empty workspace, a user can choose a template, understand what it needs, fill its required
      inputs, and find the recorded output.
- [ ] Desktop and mobile layouts retain access to the canvas, workflow settings, and run activity.
- [x] A container recreated with the same volumes can audit and export a prior execution. An isolated
      container loaded all seven template sidecars, ran a local file read, and was stopped and recreated.
      Saved settings, imported workflows, execution history, events, and artifact data were recovered.
- [x] Mechanical verification passed with `npm --prefix ui test` (245 tests), UI lint and build,
      `go test ./...`, `make vocab`, `git diff --check`, `docker compose config --services`, and
      `docker build -t wee:m215-check .`. The frontend build reports its existing bundle-size warning.
- [x] The evaluation workspace and activity changes pass 255 UI tests, lint, and the production build.
      Chrome inspection covered the idle activity dock, desktop comparison, and the routing view at
      440 CSS px using a synthetic report.

---

## M2.16 — Workspace Watches & Evaluation Jobs

**Goal:** give every workspace surface that M2.15 marks as planned a real backend. Watches and evaluations
started from the workspace use the same code and state as `wee watch` and `wee eval`.

**Depends on:** M2.14 (watcher, evaluator, report export) and M2.15 (workspace surfaces).

**Requirements:** REQ-ROUTE-13 (HTTP surface), REQ-ROUTE-15 ([routing spec](spec/routing.md)).

Tasks (each its own reviewed commit):

- [x] Watch API (REQ-ROUTE-15), pulled forward 2026-12-05 by the owner: `/api/watches` list, create, pause,
      resume, check now, and delete, persisted in `watch/watches.json` and the `watch/state.json` ledger.
      Saving validates the repo, branch, change-source connection, and the library workflow's declared
      input, then checks once to record the baseline. The loop runs inside `wee serve`: every minute with a
      token, every five minutes without one. A daily spend cap skips and keeps the base for later.
- [x] Watch status: last check, observed head, last error, and a bounded record of baseline, start, skip,
      and failure with the triggering commit. A claimed head is settled on restart from the run params.
      Tokens are read from the connection's env var per request and never stored.
- [x] Run provenance: a watch-started run records its trigger (watch, repo, branch, commit, base) in its
      run params; History shows the branch and commit. A re-execution drops the trigger.
- [x] Inputs UI: the empty-canvas Inputs step opens the Branch watches panel (also in the command palette),
      with status, recent activity, Open run, Check now, Pause/Resume, Remove, and a create form. Binding a
      watch from run preparation remains open.
      Verified with `go test ./... -race`, `go vet ./...`, `make vocab`, UI tests (266), lint, and build.
- [x] Evaluation job API (REQ-ROUTE-13), pulled forward into M2.14 on 2026-12-08 by the owner: `POST
      /api/evals` with candidates, fields, optional executions, and spend cap; `GET /api/evals/sources`
      lists the AI steps with recorded inputs; `GET /api/evals/jobs/{id}` for progress and outcome;
      `POST /api/evals/jobs/{id}/cancel`; `GET /api/evals` for history; `GET /api/evals/reports/{id}`
      reads a saved report without a model call. Jobs call `core/eval`, one at a time, and are saved
      after every call under `evaluations/jobs/`, so a job a stopped service left running reads as
      interrupted with its accounted spend and rows. It does not resume.
      Verified 2026-12-08 by `TestEvalJobFromTheWorkspace` and `TestEvalJobCancelAndInterruption`
      (`go test -race`), and against `wee serve` with a local MLX model: a job stopped by killing the
      service read as interrupted with its finished row; a full job saved its report.
- [x] Evaluations UI (2026-12-08): the Evaluations view starts a job (step, reference, fields,
      candidates with local-model suggestions, cap, optional runs), follows its progress, cancels it,
      and opens saved reports from history: scorecard, proposal, and cases filtered by disagreement,
      Contract failure, or agreement and by candidate, each linked to its recorded run. The labeled
      report viewer (REQ-UI-25) stays behind Open labeled report. `EvalRuns.test.tsx`; UI tests (312),
      lint, and build pass. Not yet checked in a browser by the owner.
- [ ] Proof: an isolated repository watch and a capped evaluation job, each survived across a container
      recreation with the same volumes. Figures recorded here.

Acceptance:

- [ ] A saved watch starts one run per new head; its input and execution are reachable from the watch;
      after the service is recreated with the same volumes, the head is not dispatched again.
- [ ] An evaluation started from the workspace respects its spend cap, can be cancelled, and its complete
      or partial report reopens from history after recreation with source execution links intact.
- [x] Verification: `go test ./... -race`; `go vet ./...`; `make vocab`; UI lint/typecheck/test/build.

---

## M2.17 — Routing-Ready Template Catalog

> **Scope (2026-12-22):** M2.17 is limited to GitHub issue triage, as [ROADMAP](ROADMAP.md) defines it. The
> tasks marked *deferred* below stay out until the owner asks for them.

**Goal:** ship six templates that each produce comparable, labelable decisions from real traffic.

**Depends on:** M2.14 (watcher, evaluator, cascade).

**Requirements:** REQ-ROUTE-16, REQ-ROUTE-17 ([routing spec](spec/routing.md)).

Tasks (each its own reviewed commit):

- [ ] *Deferred.* Deterministic node categories: preserve the separation between triggers and execution nodes, and
      define the first GitHub catalog shapes — `Branch Observer`, `PR Fetcher`, `Issue Fetcher`, and
      `List Issues` — in template and permission metadata. The public local registration/discovery API
      remains E5 after real SDK use validates the shapes.
- [x] Catalog check (REQ-ROUTE-17): a test that fails when a shipped template lacks an agreement path, a
      label source, or a trigger. Each template README states all three.
- [x] Watcher event kinds (REQ-ROUTE-16): `issue` and `workflow_failure`, with the same dedupe, rule gate,
      and spend cap as REQ-ROUTE-12.
- [x] `issue-triage`: one Worker classifies `type` from an issue URL. Read-only. `priority` and `area` were
      left out: few repositories label them, so they cannot be measured. The labels are transcribed by
      [measure.py](../examples/issue-triage/experiment/measure.py) instead of a label reader in the product.
- [ ] *Deferred.* `ci-failure-triage`: fetch the failed run's jobs and log excerpts, classify the failure
      (`flaky | infrastructure | test | build | dependency`). Label: a later attempt on the same commit
      passed without a code change → `flaky`. Log download needs a read token. Read-only.
- [ ] *Deferred.* `api-break-check`: clone base and head of a Go pull request, classify public API impact
      (`none | additive | breaking`), and label it with `apidiff` through the terminal tool. Needs the Go
      toolchain where the run executes, as `pr-review-autofix` already does for `go test`.
- [x] Narrow the shipped catalog to templates that pass the check; `dependency-audit`, `refactor-plan`,
      `release-notes`, and `test-generator` stay in `examples/` and their tests keep passing.
- [ ] *Deferred.* Review model pins against the current provider lineup; record the choice per Worker.
- [x] Proof for `issue-triage`: one run on a live GitHub issue and an
      [evaluation](../examples/issue-triage/experiment/README.md) over 120 labeled issues, with local models
      ($0). On 2026-12-22, live `issue` and `workflow_failure` watches on public repositories each started a run
      for the next new event, and none repeated after a server restart.

Acceptance:

- [x] Every shipped template passes the catalog check.
- [x] Each new template's evaluation names its label source and reports agreement with an interval.
- [x] Verification: `go test ./... -race`; `go vet ./...`; `make vocab`; UI lint/typecheck/test/build.

---

## M2.18 — Workflow Library & Guided Product

**Goal:** easy for a first-time user, complete for an experienced one, and presented like a premium product.

**Depends on:** M2.15. Independent of M2.14, M2.16, and M2.17.

**Requirements:** REQ-CTRL-08..11 ([control plane](spec/control-plane.md)), REQ-UI-26..29 and
REQ-UI-37..64 ([UI spec](spec/ui.md)), REQ-AUTHOR-06..09 ([authoring](spec/authoring.md)), REQ-RUNTIME-10..11
([runtime](spec/runtime.md)), REQ-TOOL-09 ([tools](spec/tools.md)), REQ-NOTIFY-02
([notifications](spec/notifications.md)). **Decisions:** [ADR 0022](adr/0022-step-test-runs.md),
[ADR 0025](adr/0025-revisions-return-only-what-changes.md), [ADR 0026](adr/0026-approve-with-an-edit.md),
[ADR 0027](adr/0027-approvals-that-stand.md) and [ADR 0030](adr/0030-settings-reach-a-resumed-run.md)
(all proposed).

Tasks (each its own reviewed commit):

- [x] Workflow persistence (REQ-CTRL-08): workspace-stored workflows with Workers, content-addressed
      versions, atomic writes, and list/read/save/rename/duplicate/delete endpoints under
      `/api/workflows`. Template imports create a library entry (`workflows/<id>`, suffixed on collision)
      instead of overwriting `imported-templates/<name>`. Verified with `go test ./... -race`,
      `go vet ./...`, and `make vocab`.
- [x] Workflow library (REQ-UI-28): search, last-run status, open, prepare, rename, duplicate, import, export and
      delete; open tabs restored after reload; unsaved changes guarded. Done 2026-12-23. The list stays in the
      Orchestrator instead of a screen of its own. Deleting says when a GitHub watch uses the workflow.
- Moved to the backlog on 2026-12-23: recorded demo (REQ-UI-27), now in M2.25.
- Moved to the backlog on 2026-12-23: action-driven tour (REQ-UI-26, UX1.2). The three-step tour of REQ-UI-23
      stays.
- [x] CLI and SDK in the product (REQ-UI-29): a Docs view in the main navigation with both references,
      versioned with the binary; a copyable `wee` command in run preparation and execution details. Bring
      `docs/cli-reference.md` and `docs/sdk-reference.md` up to date with every command and entry point
      that exists at that time. Docs view done 2026-12-06 and reorganized on 2026-12-23: it opens on what wee is,
      shows one page at a time with search and the page's sections in one list, the references ship with the UI build, both are
      complete, and Go tests fail when a command, flag, or exported SDK name is missing. The
      command to copy was done 2026-12-23, in run preparation and in the actions of a run.
- [x] Presentation pass: typography, spacing, motion, and empty states in the M2.15 visual direction, from
      a browser walkthrough on desktop and mobile in both themes. Done on 2026-12-06: theme-only status
      hues, sentence-case labels and lighter headings, Run activity kept on the Editor, a setup checklist on
      the empty editor, and a before-you-run line naming the model, required inputs, and a missing key.
      The browser walkthrough
      ran on 2026-12-23: every view at 1440 and 390 px in both themes, with no page errors and no
      sideways scroll. The owner then asked for more contrast on the canvas and clearer charts and Docs. Done the
      same day: AI steps in the opposite tone of the theme, tool icons colored by kind, and the
      Orchestrator, run metrics and evaluations on the same cards and chart marks. After a second look, also
      on 2026-12-23: charts that lead with what they show, a flow straight from workflow to result or reason,
      ranked bars in place of the ring, and a case comparison that groups findings by line and takes the
      person's verdict from the keyboard (REQ-UI-44, REQ-UI-48). And a Prepare run dialog that starts at its
      first input, with notifications that leave on Esc or a press outside (REQ-UI-35, REQ-NOTIFY-02).
      Last, the same day, one set of controls in every view, panel, and dialog: switches, grouped rows,
      option cards, tabs, and a confirmation dialog in place of the browser's (REQ-UI-16, REQ-UI-49).
      Checked at 1440 and 390 px in both themes, with body text at 4.5:1 or more. The step panel then got the
      same treatment: instructions first, every other group on one line with its value, and the result of a
      run on its own tab (REQ-UI-38).
- [x] Browser tab and form controls (chore): the page title and icon name WEE; every select draws the same
      arrow, inset like the field's text.
- [x] Step editing on the canvas (REQ-UI-37): an expandable add-step control that connects the new step,
      delete from a step menu with undo, and the AI step's model chosen on the step. Done 2026-12-06.
- [x] First step from the empty Editor (REQ-UI-37 and REQ-CTRL-08, owner-approved on 2026-12-09):
      reuse the canvas step picker, save the selected step as a workspace workflow, and offer a
      read-only filesystem starter that can run without a model. Template browsing remains available.
      Adding a step saves it, and Run starts execution.
- [x] Workflow permissions (REQ-CTRL-09): a read-only endpoint with each tool's schemas and the
      workflow's sandbox (workspace root, allowed commands and hosts, timeout). The sandbox part is done
      (2026-12-22). The tool listing moved to the backlog (UX1.4).
- [x] Step settings panel (REQ-UI-38, REQ-UI-42): headed groups, labels above fields, name and actions kept
      in view, expandable text fields, Markdown file import, and tool step forms with their permissions.
      Done on 2026-12-22, and the Markdown file import on 2026-12-23.
- [x] Easier steps (REQ-UI-17, REQ-UI-50, requested by the owner on 2026-12-22): AI steps and tool steps that
      differ in shape, depth and icon, and one searchable list of actions, also inside a connection.
- [x] Connections and compact steps (REQ-UI-52..53, owner-approved on 2026-12-22): lines in right angles around
      the steps, conditions written on them, the path a run followed, and smaller steps from left to right.
- [x] Assistant target (REQ-UI-51, requested by the owner on 2026-12-22): the assistant names the step or
      workflow each request changes, and warns when a draft goes beyond the step.
- Moved to the backlog on 2026-12-23: step test runs (REQ-CTRL-10, REQ-UI-43, UX1.3), once ADR 0022 is
      accepted.
- [x] Step output viewer (REQ-UI-39): a dialog with step, type, cost, and duration; rendered Markdown,
      formatted JSON, diffs; copy and download. Done 2026-12-23.
- [x] Run charts (REQ-UI-44, owner-approved on 2026-12-22): results, failure reasons, spend and time for
      the last 30 finished runs, in place of the seven-day card. A run's Metrics tab uses the same charts.
- [x] Dock and floating header (REQ-UI-45, requested by the owner on 2026-12-22): navigation in a dock at
      the left of every view, one header row over the canvas, and a run on its own tab.
- [x] One evaluation card (REQ-UI-46, requested by the owner on 2026-12-22): verdict, then each model on one
      agreement scale with its interval and threshold.
- [x] Run page, evaluation report, keyboard and movement (REQ-UI-47..49, requested by the owner on
      2026-12-22): details as clear as the charts, Esc and arrows everywhere, animated screen changes.
- [x] Outputs, logs and changes (REQ-UI-39, REQ-UI-54..55, requested by the owner on 2026-12-23): the output on
      the step, the log grouped by step, every change as on a pull request, version history, and what changed
      since a workflow last worked. Done 2026-12-25.
- [x] Every window size (REQ-UI-61, requested by the owner on 2026-12-24): each view, panel and dialog checked in a
      browser at 36 window sizes in both themes, the assistant at 55, and random use while the window changes size.
      Done 2026-12-25.
- [x] Work that keeps its place (REQ-UI-56..60, REQ-AUTHOR-06..08, REQ-RUNTIME-10, REQ-NOTIFY-02, requested by the
      owner on 2026-12-23): a run and a panel for each workflow, a conversation for each workflow that shows what
      the model does, edits inside a diff, actions on each finding, and Back, Forward and reload. Done 2026-12-25.
- [x] One line for a run, and the review beside the canvas (REQ-UI-22, REQ-UI-30, REQ-UI-61, REQ-NOTIFY-02,
      requested by the owner on 2026-12-25): Run activity opens only when a person opens it and never carries the
      review, one set of words for how a run stands, and a cancelled step told apart from a failed one. Done 2026-12-25.
- [x] Settings without a restart (REQ-CTRL-11, requested by the owner on 2026-12-25): a change counts for the next
      run and for one that goes on (ADR 0030). Done 2026-12-25.
- [x] What a workflow uses, and where its result went (REQ-UI-62, requested by the owner on 2026-12-25): models,
      keys, sites, commands and folder with their state before a run, the address a step uses, and a link to what
      the run published. Done 2026-12-25.
- [x] The artifact on the step (REQ-UI-63, REQ-TOOL-09, requested by the owner on 2026-12-25): the result itself,
      formatted by its kind, with its link; PDFs and images kept whole; and step cards whose rows line up in every
      state. Done 2026-12-25.
- [x] A new AI step, whole (REQ-AUTHOR-09, requested by the owner on 2026-12-25): a draft describes the step it adds,
      and the assistant can write a step added by hand. Done 2026-12-25.
- [x] Panels that take turns (REQ-UI-64, REQ-UI-30, requested by the owner on 2026-12-25): the review, step settings,
      assistant and Run activity open and close in one movement, the review comes and goes by itself, and the canvas
      goes back to its place and zoom. Done 2026-12-25.
- Replaced on 2026-12-23: the data-first home (REQ-UI-40) by the run charts of REQ-UI-44.
- Resolved: hiding the Evaluations view (REQ-UI-41). `wee eval` and the app both produce reports now.

Acceptance:

- [x] A UI-edited workflow survives a reload and a container recreation, with its versions. Checked on
      2026-12-23 by stopping `wee serve` and starting a new process on the same workspace, not in a container.
- [x] A copied `wee` command reproduces the run's inputs, budget, and cache mode
      (`TestServeCommandRepeatsTheRun`).
- [x] Verification: `go test ./... -race`; `go vet ./...`; UI lint/typecheck/test/build.

---

## M2.19 — Human Review Checkpoints

**Goal:** a paused run asks a person to approve, request changes, or reject, and keeps every decision.

**Depends on:** M2.5 (approval checkpoints) and M2.15 (workspace surfaces).

**Requirements:** REQ-RUNTIME-09 ([runtime](spec/runtime.md)), REQ-UI-30..31 ([UI spec](spec/ui.md)),
REQ-EVENT-01 extension; decision: [ADR 0019](adr/0019-request-changes-at-approval-checkpoints.md).

Tasks (each its own reviewed commit):

- [x] Scope: ADR 0019, REQ-RUNTIME-09, REQ-UI-30..31, the catalog entry, ROADMAP and this plan.
- [x] Events and schema: `ApprovalChangesRequested` in the domain and UI event types (the event schema
      keeps `type` an open string); optional `revise` on workflow nodes in the domain, workflow schema, UI
      model, and SDK (`Builder.Revise`), validated by `validate.Graph` as an upstream Worker node. The
      `reason` on `ApprovalRejected` is a payload field, written by the control-plane step. Verified by
      `validate.TestGraphChecksReviseTarget`, `sdk.TestReviseSetsTheNodeRevisionTarget`, `TestSchemaDrift`,
      and the UI canvas round-trip with `revise`.
- [x] Engine: `engine.RevisionTarget` resolves the revision target; the target Worker re-runs with its
      previous output and every round's feedback as always-admitted context items whose hashes enter the
      cache key; an unchanged proposal is requested again; `engine.MaxRevisionRounds` (3) is the bound the
      control plane enforces. Verified by `TestChangeRequestRevisesOnlyTheTargetAndApprovesTheNewProposal`,
      `TestUnchangedProposalIsRequestedAgain`, and `TestRevisionTarget`.
- [x] Control plane: `POST /api/executions/{id}/approvals/{checkpoint}/request-changes` with feedback, an
      optional reason on reject, and approvals that report the revision target and rounds left. Decisions
      survive a restart. One lock covers the check, the append, and the launch of each decision. Verified
      by `TestRequestChangesRevisesTheWorkerUntilTheBound` and `TestRejectRecordsAnOptionalReason`.
- [x] UI: the review panel with the complete change and three decisions; run activity opens on pause; the
      paused node is marked on the canvas; the approval notification links to the panel; decision history
      in run activity; History shows runs waiting for a person. Filesystem writes now carry a real diff
      against the current file. Two fixes found on the way: the live stream closed at the first recorded
      `ExecutionFinished`, hiding a resumed segment that had already finished, and a decision left the
      run shown as paused while it continued. Verified by `ReviewPanel.test.tsx`, `approvals.test.ts`,
      `live.test.ts`, `notifications.test.ts`, `TestEventsReplaysEveryFinishedSegment`, and a browser
      pass against `wee serve` with a local model stub: request changes, revised proposal, approve.
- [x] Template: `pr-review-autofix@1.3.0` declares `revise: fixer` on the steps that write what `fixer`
      produced (`apply-fix`, `stage`, `commit`, `create-blob`, `create-tree`, `create-commit`); steps fed only by
      `push-plan` revise it by inference, and `test` offers approve and reject only. Bundle regenerated.
      Verified by `TestFlagshipIsValid`.
- [ ] Proof: a real `pr-review-autofix` run with one change request in a disposable clone, spend recorded
      here.

Acceptance:

- [x] A change request re-runs only the revision target and its downstream; the reviews are reused, not
      paid again.
- [x] The revised proposal pauses at a new checkpoint, and approving it applies the revised change.
- [x] A decision survives a service restart; a fourth change request for the same target is refused.
- [x] The run's history shows the request, the new proposal, and the approval in order after a reload.
- [x] Verification: `go test ./... -race`; `go vet ./...`; `make vocab`; UI lint/typecheck/test/build.

---

## M2.20 — Local Models

**Goal:** any template runs on a model served from the person's own machine, without editing it.

**Depends on:** M2.9 (connections) and REQ-MODEL-04 (configurable base URL).

**Requirements:** REQ-MODEL-06..07 ([model providers](spec/model-providers.md)), REQ-CLI-06
([CLI](spec/cli.md)), REQ-UI-32..33 ([UI spec](spec/ui.md)); decision:
[ADR 0020](adr/0020-run-level-model-override.md).

Found before scoping, against a local MLX server: the model path already works through an
OpenAI-compatible connection and Worker `provider`/`model`; an OpenAI-compatible connection received
`OPENAI_API_KEY` (fixed first, REQ-CONN-02); a model that reasons before answering can spend its whole
`max_tokens` budget and return empty content; `wee run` ignored the workspace's connections.

Tasks (each its own commit):

- [x] Fix: an OpenAI-compatible endpoint gets only its own key. Verified by
      `providers.TestCompatibleEndpointGetsOnlyItsOwnKey`.
- [x] Scope: ADR 0020, REQ-MODEL-06..07, REQ-CLI-06, REQ-UI-32, ROADMAP and this plan.
- [x] `wee run` resolves providers from the workspace settings through the same code as `wee serve`.
      Verified by `cmd.TestRunUsesTheWorkspaceModelConnections`.
- [x] `GET /api/connections/{id}/models` lists a saved OpenAI-compatible connection's models with its key.
      Verified by `server.TestConnectionModelsListsWithTheConnectionKey`.
- [x] Run-level model override: `model` on `POST /api/run`, recorded in the run parameters and reapplied
      on resume and re-run; `wee run --model provider:model`; unknown provider refused before the run. A
      `wee run --resume` without `--model` whose pinned models differ from the Worker files is refused
      rather than switching models. Verified by `cmd.TestServeRecordsTheRunModelAndReappliesIt`,
      `cmd.TestRunModelFlagOverridesEveryWorker`, and `cmd.TestParseModelFlag`.
- [x] UI: the local model preset and its model check in Settings; the model choice in run preparation.
      Run opens the run dialog when the workflow declares inputs or the person has an OpenAI-compatible
      connection; otherwise it still runs at once. Verified by `SettingsModal.test.tsx`,
      `RunInputsModal.test.tsx`, `Toolbar.test.tsx`, and `liveStore.test.ts`.
- [x] Guide: `docs/local-models.md`; links from the self-hosted guide, the CLI reference, and the README.
- [x] Added by owner request after the proof: the Worker editor lists a local connection with the models its
      server serves (it offered OpenAI's names before), takes a typed model id, and starts a new Worker
      with no model instead of `openai`/`gpt-4o-mini`; save waits for a model. Each canvas Worker node shows
      its declared model, or "Choose a model". Without a saved model connection the editor says to add one
      in Settings, and it reloads the connections when Settings are saved. REQ-UI-33. Verified by `WorkerEditor.test.tsx` and
      `Canvas.test.tsx`.
- [x] Proof (2026-12-05): `mlx_lm.server` 0.32.2 serving `mlx-community/Qwen3-4B-4bit` on
      `127.0.0.1:8080` with `--chat-template-args '{"enable_thinking": false}'`, and `wee serve` with no
      OpenAI key set. In the browser: Settings > Add Local model > Save > Check server listed the model;
      the shipped `dependency-audit` template, imported unedited, ran from the run dialog with Model = Local
      model. Execution `dependency-audit-20261205T191933-9be684` succeeded at $0.0000 and 1,628 tokens; its
      snapshot pins `audit@1.0.0` on `local:mlx-community/Qwen3-4B-4bit` with the template's own
      `max_tokens` and `temperature`, and its run parameters record the model. From the terminal,
      `wee run examples/dependency-audit/workflow.yaml --model local:mlx-community/Qwen3-4B-4bit` succeeded
      with the same totals.

Acceptance:

- [x] A shipped template runs on a local model chosen in the run dialog, and its snapshot shows that model.
- [x] Resume and re-run of that execution use the same model.
- [x] No OpenAI-compatible endpoint receives a key its connection does not name.
- [x] Verification: `go test ./... -race`; `go vet ./...`; `make vocab`; UI lint/typecheck/test/build.


## M2.21 — Easy Mode

**Requirements:** REQ-MODEL-08, REQ-UI-34..36, REQ-CLI-07, REQ-SDK-05.

- [x] Discover local models from fixed endpoints in the service, CLI, and SDK.
- [x] Save model edits and use the updated step version in Run, Details, and the canvas.
- [x] Guide run setup, warn about small models, and keep runs visible when editor tabs close.
- [x] Ship four read-only starters and simplify the public docs. Retire the vocabulary gate ([ADR 0021](adr/0021-plain-language.md)).
- [x] Live proof on 2026-12-05. Chrome detected MLX, saved Qwen3 4B on the Dependency Audit AI step as
      `audit@1.0.1`, updated the canvas, and kept the run visible when the workflow tab closed. The resumed
      run `dependency-audit-20261206T043546-c7f971` used the saved model against a minimal test manifest.
      The CLI discovered and called the same model. Both completed at 579 tokens and $0.
- [x] Verification: Go race suite and vet, Compose config, UI typecheck, lint, 291 tests, and build.
      Run preparation inspected in Chrome on desktop and in a 440px mobile viewport.
- [x] Follow-up on REQ-UI-34..36. Group model advice with model identity, distinguish recorded
      and upcoming models, and place configuration and execution actions with the data they affect.
      Verified on the canvas, run preparation, Settings, and recorded run activity in Chrome
      at desktop and 440px mobile widths.
- [x] Restored PR Review Autofix as an advanced template alongside the four starters. Added a separate
      Advanced view, PR link validation, checkout and GitHub setup guidance, and clearer per-step approval
      controls (REQ-UI-36, REQ-UI-30). Imported the restored 21-step bundle in Chrome, checked Run at 440px,
      and verified the changed approval panel on an isolated pending file write.
- [x] Added Orchestrator as the starting view. It shows saved workflows, next-run setup, recent activity,
      and workspace settings. Editor changes, names, tabs, and reusable run setup survive reloads
      (REQ-CTRL-08, REQ-UI-28, REQ-UI-34..36).
- [x] Verified in Chrome at desktop and 440px. Restored the renamed PR Review workflow, its 60,000-token
      budget, an MLX model, and a saved PR input after reload. A read-only smoke run appeared on its
      own workflow row and in recent activity. Passed Go race and vet, plus UI build, lint, and 296 tests.
- [x] Returned startup to the Editor. The separate Orchestrator dashboard shows saved workflows,
      running executions, approvals, and seven days of recorded runs, tokens, and spend. Dashboard
      card order is saved per workspace in the browser (REQ-UI-28, REQ-METRIC-01).
- [x] Verified Editor startup, the saved workflow list, and card order after dragging and reloading
      in Chrome. Checked desktop and 440px layout. UI build, lint, and all 299 tests passed.

---

## M2.22 — From Failure to Fix

**Goal:** a run that fails or stops says why, and what to do next is one press away.

**Depends on:** M2.18. Requested by the owner on 2026-12-26, before E3.

**Requirements:** REQ-UI-65..69 ([UI spec](spec/ui.md)), REQ-BUDGET-05..06 ([budgets](spec/budgets.md)), REQ-RUNTIME-12
([runtime](spec/runtime.md)), REQ-TOOL-10 ([tools](spec/tools.md)). **Decision:**
[ADR 0031](adr/0031-a-limit-keeps-what-was-paid-for.md) (proposed).

Tasks:

- [x] Commands and Git hooks start without the credentials of WEE; `terminal.env` names the ones a command needs.
- [x] A model's answer cut at its output limit is finished with one more call, in a step and in the assistant.
- [x] A cost or token limit stops what has not started. Steps at work finish, and a run with nothing left to start
      succeeds with a warning.
- [x] Raise the limit of one stopped run and go on, in the app, over the API and, for cost, with
      `wee run workflow.yaml --resume <id> --budget <usd>`.
- [x] **Resume from here** and **Fix with AI** on the card, the settings, the result and the page of the run.
- [x] What an AI step thinks and writes, while it does, on its card and in its panel.
- [x] The changes of a file that a step rewrote, and of an AI step the assistant corrected, since the draft before or
      the saved version.
- [x] **Changes**, **Formatted** and **JSON** side by side in the output, and a download on the card.
- [x] Steps that change something say **Asks first** on the canvas, in their settings and before a run.
- [x] A step corrected after it failed is not offered a resume anywhere: beside it, in the bar or on the page of the run.
- [x] The owner closed M2.22 on 2026-12-26. ADR 0031 stays proposed until the owner accepts it.

Verification on 2026-12-26: `go vet ./...` and `go test -race ./...` (35 packages), `pnpm lint`, `pnpm typecheck` and
`CI=true pnpm test` (607 tests). A browser pass with a stand-in model: a step whose answer has the wrong fields, a run
that stops at 2,000 tokens and goes on at 4,000, a reviewed file with an edit, a step corrected after it failed, a key
that is missing, and a draft corrected twice. At 1440 and 390 px, in light and dark.

## M2.23 — An Assistant That Looks First

**Goal:** the assistant answers from the project and from what happened, and a long conversation keeps its start.

**Depends on:** M2.22. Requested by the owner on 2026-12-26, before E3.

**Requirements:** REQ-AUTHOR-10..19 ([authoring](spec/authoring.md)), REQ-BUDGET-07 ([budgets](spec/budgets.md)),
REQ-CTRL-10, REQ-CTRL-12 ([control plane](spec/control-plane.md)), REQ-UI-54, REQ-UI-70 ([interface](spec/ui.md)). **Decisions:** [ADR 0032](adr/0032-the-assistant-may-look.md),
[ADR 0033](adr/0033-the-assistant-keeps-its-history-in-the-project.md) and [ADR 0022](adr/0022-step-test-runs.md).

Tasks:

- [x] The model can ask to open things before it answers, up to a limit, with any provider.
- [x] Files, lists of files, changes not committed and past runs of the workflow, without what usually holds secrets.
- [x] **Can look at the project**, off at the start, kept for each project and model provider and checked by the server.
- [x] Each thing opened or refused, in the conversation as it happens, and the names beside the saved version.
- [x] Every earlier request and its decision goes with a new one, not only the last ten.
- [x] A try with a real model: hosted, with gpt-4.1. The owner deferred the one with a local model.
- [x] The owner accepted ADR 0022, ADR 0032 and ADR 0033, and closed M2.23 on 2026-12-28.

Added by the owner on 2026-12-27, in this order. The owner asked for all of them one after another, with one review at
the end:

- [x] Tokens (REQ-BUDGET-07): the answer's format without white space, the start of a prompt kept by the provider between
      calls of the assistant, and cached tokens in the count and the cost.
- [x] History (REQ-AUTHOR-12): conversations kept in the project and not in the browser, with search and names.
- [x] Moving inside a conversation (REQ-AUTHOR-13): between requests, to the draft that waits, to the end, and a search. The steps, files
      and runs an answer names open where they are.
- [x] Context (REQ-AUTHOR-14): what goes with each request and how much of it there is. What the assistant opened stays known in the
      requests after.
- [x] Memory of the project (REQ-AUTHOR-15): short notes that hold in every conversation. The assistant suggests one, and the person
      keeps, edits or deletes it.
- [x] More of an agent (REQ-AUTHOR-16, 17): search in the project, a plan, a question when something is not clear, and
      reading up to the budget and not three rounds. After a draft it offers to test a step, reads the result and
      corrects. The person presses the button of every test. ADR 0032 was changed for it.
- [x] Testing one step alone did not exist: ADR 0022 only proposed it. The part this needs was built (REQ-CTRL-10), and
      the rest of UX1.3 stays in the backlog.
- [x] Found on the way: prices of current models, and the last run that goes to the assistant, which had a step's result
      in base64 and not as text.

Added by the owner later on 2026-12-27, about using the assistant:

- [x] What was checked and what was not (REQ-AUTHOR-17, 19): beside Save, and a test result beside the success criteria,
      for the person to judge.
- [x] Going back (REQ-CTRL-12, REQ-UI-54): undo the last change in the conversation, or go back to any version. Each
      change by AI is in the history with its request, what the assistant said and the model.
- [x] Requests while it works (REQ-AUTHOR-18): they wait in order and can be changed or removed, or cut in.
- [x] The draft on the canvas (REQ-UI-70), with what is new, changed and removed.
- [x] Changing one part of a draft (REQ-AUTHOR-19), also a step that only the draft has.
- [x] Less on screen while it works (REQ-AUTHOR-16), and the browser tab says when it ended.
- [x] Found on the way: after a save, a step added in the middle could cover the next one on the canvas, and a removed
      step was offered for a test.

- [x] From the owner's try with a real model (gpt-4.1): a correction keeps the rest of the draft, a rule is suggested
      once, a request for the whole workflow stays so, and the lists of conversations and notes were redone.

Left out: a plan that must be approved before every draft, and more confirmations. Both slow every request to catch a few.

TOON was measured and left out on 2026-12-27. Against JSON without white space it takes 10 to 15% more tokens for four of
the example workflows and 14% more for the answer's format. It takes 28% less for a table of ten runs, which is not worth
a second format. On `pr-review-autofix`, one request that reads twice went from 35,275 to 32,320 input tokens, and with
the prompt kept its input costs about 46% less on Anthropic, by its published prices. Tokens were counted with
the `o200k_base` tokenizer, so they are close to and not equal to those of Anthropic.

Verification on 2026-12-26: `go vet ./...`, `go test -race ./...`, `pnpm lint`, `pnpm typecheck` and
`CI=true pnpm test` (611 tests). Each guard was removed in a copy to see a test fail. A browser pass with a stand-in
model: a failed run, a file, the changes and a refused `.env`, at 1440 px, and the switch at 390 and 1280 px, in light
and dark. No real model was used.

Verification of the six additions on 2026-12-27: `go vet ./...` and `go test -race ./...` (35 packages),
`pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck` and `CI=true pnpm test` (631 tests), on this computer
with Node 24 and not the Node 20 of CI. The guards of a step test were removed in a copy to see a test fail. A browser
pass with a stand-in model: a question and its choice, a plan, a search, a note, a draft, a step tested and its result
read by the assistant, the run of the test, then history and notes, at 1440 and 390 px, in light and dark. No real model
was used. Approval of a test that writes was tested in the engine, not in the browser.

Verification of the changes to how the assistant is used, on 2026-12-27: `go vet ./...`, `go test -race ./...`,
`pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck` and `CI=true pnpm test` (651 tests), on this computer
with Node 24. A browser pass with a stand-in model at 1440 px: two requests that wait and one removed, a draft on the
canvas, a step chosen on it, the saved version and back, two saves, the versions by AI, and going back to the first
version. A draft of a new workflow too. In dark, a draft, a test beside its criteria and the versions. At 390 px, the
request, what waits and the draft. No real model was used. The title of the tab and **Stop and send now** were tested in
unit tests, not in the browser.

## M2.25 — Try It in the Browser

**Goal:** a person tries WEE without installing it, setting up a model or risking a project of theirs.

**Depends on:** M2.23. Requested by the owner on 2026-12-27, before M2.24.

**Requirements:** REQ-UI-27, REQ-UI-71 ([interface](spec/ui.md)), REQ-CTRL-13 ([control plane](spec/control-plane.md)).

Tasks:

- [x] An example that needs no repository and publishes nothing, `examples/first-review`. Its small project comes with the copy.
- [x] A real run of it, recorded with a local model and checked by the server each time it is opened.
- [x] **Watch a recorded run** on the first screen, when there is no model.
- [x] One public address for a forwarded port (`--public-url`).
- [x] The environment in `.devcontainer/`, and the link in the README.
- [x] The owner chose GitHub Codespaces on 2026-12-28, with the Go image and the Node installer of the Dev Containers project.
- [ ] The owner tries the link once it is on `main`.
- [ ] A person who never saw WEE goes from the link to a finished run without help.

GitHub Codespaces was chosen for the build because its forwarded ports are private unless the person changes them. For
CodeSandbox no way to keep a port private was found in its documentation, so the rule of the roadmap leaves it out. Neither
was tried in a real account. Each person uses the hours of their own GitHub account.

Verification on 2026-12-28: `go vet ./...`, `go test -race ./...` (35 packages), `pnpm install --frozen-lockfile`,
`pnpm lint`, `pnpm typecheck` and `CI=true pnpm test` (661 tests). In a browser, light, dark and at 390 px, the recording
played to its end with no run made and no request to another host. The environment was built with the Dev Containers
command line in Docker, with a made-up Codespaces address: WEE stayed up, refused another address, and did not have the
repository token.

## M2.26 — Templates That Do Real Work

**Goal:** the first workflows a person opens show what a workflow does better than one question to a model.

**Depends on:** M2.25. Requested by the owner on 2026-12-28, because the templates that existed were too simple.

**Requirements:** REQ-INPUT-06 ([inputs](spec/inputs.md)), REQ-UI-36 ([interface](spec/ui.md)), REQ-CTXPOL-04
([context](spec/context-policies.md)), REQ-TOOL-11 ([tools](spec/tools.md)).

What each template tests, as the [product plan](PRODUCT-PLAN.md) asks before the catalog grows:

| Template | The question it answers for us |
| --- | --- |
| Ask Your Docs | Does a check of each fact remove what the documents do not say? |
| Deep Research | Does a reviewer that reads the abstracts again remove findings that go beyond them? |
| API Security Review | Does writing the facts of each request first stop findings that the evidence does not show? |
| Three Ways | Are three solutions that did not see each other more different than three asked together? |

Tasks:

- [x] An AI step reads the inputs it names, in the engine, the evaluations, the datasets and the editor.
- [x] The four templates, with their examples and what a small model did with each.
- [x] They come first in the gallery, and say when they ask for approval.
- [x] No script in a template, and no Node.js in the Docker image. The filesystem tool searches documents (REQ-TOOL-11).
- [x] The README with the ways of working and pictures of the app.
- [x] A JSON web response reaches an AI step once. Before, the step paid for the same text twice.
- [x] The owner accepts ADR 0034 (2026-12-30).
- [ ] A run of each with a larger model. Deferred by the owner when the milestone closed, on 2026-12-30.
- [x] The Docker image built and tried.

Verification on 2026-12-28, with `Qwen3-4B-4bit`: the four ran from start to end in the terminal, and Three Ways and Ask
Your Docs also in a browser, up to the approval and to the result. Ask Your Docs answered a question the documents do not
cover, and was corrected later, as below.

The owner then decided that no template may need JavaScript. Two of them ran a script: it was outside the version and the
exported file of the workflow, it put Node.js in the image, and permission for `node` is permission for any program. The
search of Ask Your Docs became an operation of the filesystem tool, with the same passages in the same order. Dependency
Rescue, which corrected npm packages, gave its place to API Security Review.

With the same small model, API Security Review found two of the three flaws of its example in five runs, with no false
alarm, and none in a copy where they are corrected, in three runs. In the first version, which asked for a list of flaws, it
invented one of each kind and the check let them pass. What changed that was an entry for each request, with the facts
before the conclusion and "nothing wrong" as an answer.

Ask Your Docs was then corrected. For a question the documents do not cover, it said yes and cited lines about something
else, and its places were often one or two lines off. Now it writes what each line says about the question before it
answers, the check runs only when something was found, and the search gives each line with its whole place. With the same
model, eleven of twelve questions were answered well: six of six with an answer in the documents, and five of six without.

The example has five short files, and that hid a weak search. On the guides of WEE, with twenty questions in English and in
Portuguese that do not use the words of the guides, the passage with the answer reached the AI step for 16 of 40, and
for 3 of 20 in Portuguese. Three changes took it to 31 of 40:

- The first step writes three lines that could be the answer, in the language of the documents, not a few words.
- Passages have at most 12 lines, not 40, and about 4,000 tokens of them are given, not six.
- The headings above a passage and the path of its file count as words of it.

Those numbers were too good, because the changes were chosen with the same questions. With twenty new ones in both
languages, written about passages drawn at random, the passage was among the ones given for 19 of 40. Then:

- An answer names a passage, its file and its lines, not one line. Of 55 places, 51 were real passages.
- The amount of text is a setting of the step, `maxCharacters`. With 32,000 characters in place of 16,000 the right
  passage was there for 27 of 40, but the small model did not answer better, and it took up to two and a half times as long.
- A step that chooses passages before the answer was tried and left out. The small model lost the right passage in 5 of
  the 15 questions where it had it.
- The first step has an example of a statement, because in Portuguese it often wrote the question again. On the new
  questions this changed nothing: 19 of 40 against 21, which is within chance.

Of twenty answers to new questions, read by one reviewer, 9 were right, 5 incomplete, 3 wrong, and 3 said that the
documents did not have it when they did. The twelve questions of the example all end well.

Search by meaning was measured with the same passages, outside WEE, with a small embedding model that also runs on a
laptop. In 16,000 characters, together with the words, it had the right passage for 28 of the 40 new questions, against 18
with the words alone. The first questions did not show this: 33 against 31. It needs a second model, an index and an ADR,
so it is not in this milestone.

A real GitHub comparison, as the text of one AI step, went from 13,699 to 7,040 tokens when it was sent once.

## M2.27 — Search That Finds the Answer

**Goal:** a question in the person's own words finds the passage that answers it.

**Depends on:** M2.26. Approved by the owner on 2026-12-29, before M2.24, with
[ADR 0035](adr/0035-search-by-meaning-with-small-local-models.md) and [ADR 0028](adr/0028-limits-with-a-reason.md).

Tasks:

- [x] The [questions](../examples/ask-your-docs/questions.yaml), with the right passages and answers, before the code.
- [x] Search by words and meaning, with the numbers of each passage saved (REQ-TOOL-12).
- [x] A reranker puts the passages in order (REQ-TOOL-13).
- [x] The search measured with the questions, in WEE itself.
- [x] The contents of a folder and the sections of a search (REQ-TOOL-14, REQ-TOOL-15), and Ask Your Docs built on them.
- [x] The models are chosen where the run starts, and no template names one: search models in the step (REQ-TOOL-12), AI
      steps without a model ([ADR 0036](adr/0036-an-ai-step-may-leave-its-model-to-the-run.md), REQ-MODEL-09), one place
      to choose (REQ-UI-72).
- [x] The record of a search says which models it called and why each passage is there (REQ-TOOL-17, REQ-TOOL-18,
      REQ-UI-73).
- [ ] The answers measured: at least 14 of 20 right. The first tries did not reach it, and the workflow of 2026-12-30 was
      only measured with the tuning questions.
- [ ] A guide for one server with the three models. The one for [oMLX](local-models.md#one-server-for-ask-your-docs) is
      written; llama.cpp was not measured.

The questions are about the guides of another product: 103 files and 1,052 passages, four times as many as the guides of
WEE. The passages were drawn at random. With only the words of the question, the right one is among the first five for 5 of
40, so this set is harder than the last one. The numbers of the acceptance stay as they were.

One server was tried before the code, on 2026-12-29: oMLX 0.8.9 on an Apple M5 with 16 GB, with `Qwen3-4B-4bit`,
`Qwen3-Embedding-0.6B-4bit-DWQ` and `Qwen3-Reranker-0.6B-4bit`, a limit of 6 GB, for half a minute. It used 4.5 GB at
most, and 3.5 GB with the three loaded and idle. It read 265 passages in 9 seconds, and put 40 passages in order in 0.8
seconds. On 14 questions of the last set, words and meaning found the same as the measurement made without a server, and
the reranker differed by one question. Unloading an idle model was not tried.

The search was then measured in WEE on 2026-12-29, with the 40 questions. The table says for how many the right passage was
given, by how much text is given:

| Search | 4,000 characters | 8,000 | 16,000 |
| --- | --- | --- | --- |
| Words | 10 | 15 | 20 |
| Words and meaning | 20 | 28 | 31 |
| Words, then the reranker | 19 | 23 | 25 |
| Words and meaning, then the reranker | 23 | 29 | 34 |

So the search passes its first number, 30 of 40. The owner then raised it to 35 of 40, on 2026-12-29, and it does not
pass that one yet. Changes to the search are chosen with 29 other questions, about other passages drawn at random.

The forty were twenty questions in English and in Portuguese: 18 and 16 of 20. On 2026-12-30 the owner chose English
only. To leave out the Portuguese alone would make the number easier with the same search, so twenty new questions in
English took its place, and the Portuguese ones are measured apart.

On the forty in English, measured once on 2026-12-30, the same search gives the right passage for **35 of 40**: 18 of the
first twenty and 17 of the new ones. That is the number the owner asked for, with nothing to spare. By how much text:

| Search | 4,000 characters | 6,000 | 8,000 | 12,000 | 16,000 |
| --- | --- | --- | --- | --- | --- |
| The reranker reads 40 passages | 28 | 32 | 32 | 33 | 35 |
| The reranker reads 60 passages | 27 | 30 | 32 | 32 | 33 |
| The reranker reads 80 passages | 27 | 30 | 32 | 32 | 32 |

Sixty was a little better with the tuning questions (28 of 29 against 27) and worse here, so it stays at forty. To put the
two orders together, or to leave out repeated passages, did not help either. In Portuguese, measured only with sixty, it
is 17 of 20.

The measurement found a defect: WEE sent 40 passages to the reranker in one request, and with the three models loaded
oMLX went over 6 GB. Now a request has at most 8, the shortest together. The search with the three then took 4.6 GB at
most, and the whole template 5.5 GB, and no request was refused.

The first search of the folder took 29 seconds, and the next ones less than one.

The first try of the answers did not pass. Of 20, 10 were right, 4 incomplete and 5 wrong, and one did not run. The
right passage was given for 16 of them, so the model of 4 billion parameters had it and used another. In every answer it
said that it had found one. The check did not run for 10 of the 20: the inner limit of oMLX was 4.5 GB in this test, and it
refused the request. With 6 GB there, it went over 6 GB in all.

The second try, on 2026-12-30, had the first twenty questions in English and the answer step without the check: **12 right,
4 incomplete and 4 wrong**, about 13 seconds each. The number to reach is 14. The passage was given for 18 of them, and
the model said each time that it had found one. With eight tuning questions, neither 6,000 characters in place of 16,000 nor
shorter instructions gave more right answers, so the template did not change. The template with its check has not been
measured again.

A second round, on the same day, did not raise the numbers:

- **80 passages for the reranker.** The tuning questions, with two versions of the text to search for, went from 50 to 55
  of 58. The forty went from 35 to 32. In all, 85 against 87 of 98: these sets cannot tell the two apart, so it stays at
  forty, which is faster. The search finds the passage for about 85% of the questions, and 35 of 40 is not a floor.
- **Neighbours of the best passages, other weights, or a place kept for each list.** No gain over the tuning questions.
- **A verdict for each passage before the answer.** On the eight hardest tuning questions, worse (0 of 7 used the right
  passage, against 3 of 8) and almost three times slower.
- **The thinking phase of the model.** 11 of 20 right, 3 incomplete, 5 wrong and one that said it did not know, 23 seconds
  each. This ran with 80 passages, and two of the twenty lost their passage because of it.

One defect was found on the way. The documents went to the model as one line of JSON, with the question before them. Now a
long text goes as text, with the question after it (REQ-CTXPOL-05, REQ-INPUT-06). On the same eight questions it gave the
same number of right passages, a little faster.

Every version of the answers stays between 10 and 12 of 20 with the model of 4 billion parameters. A hosted small model
was measured later, below.

**Reading the documents before the question** was tried in a script, on 2026-12-30, with no change in WEE. The model of 4
billion parameters wrote three questions that each of the 1,052 passages answers: 9 minutes, 4.3 GB at most. The search
then compared the question with them.

| Search | Tuning (58) | The forty |
| --- | --- | --- |
| As it is: the model writes possible answers when the question comes | 50 | 35 |
| Without those texts | 46 | 29 |
| Questions written before, in place of those texts | 50 | 32 |
| Both | 52 | 35 |

So the order of the steps does not decide it. The same data shows where the passage is lost. The first 60 of each list of
today, about 125 passages, have it for 56 of 58 and 37 of 40. With every list of this test, the questions included, about
200 passages have it for 58 of 58 and 40 of 40. The reranker of 0.6 billion parameters then puts it among its first five
for only 40 of 58 and 26 of 40. The step to improve is the one that puts the passages in order. The questions written
before may be worth their cost after that, and not now.

**A larger reranker** was then tried, `Qwen3-Reranker-4B` in 4 bits (2.1 GB), in WEE itself and with no change in the
order of the steps.

| The right passage, of 40 | Reranker of 0.6B | Reranker of 4B |
| --- | --- | --- |
| Is the first one | 15 | **22** |
| Is among the first five | 26 | **32** |
| Is given in 4,000 characters | 28 | **31** |
| Is given in 12,000 characters | 33 | **35** |
| Is given in 16,000 characters | 35 | 35 |
| Time of a search | 1 to 2 seconds | 4.4 seconds |

The tuning questions said the same before: first for 43 of 58, against 25. This is the first change that both sets confirm.
A request has at most 4 texts now, and the whole template took 5.1 GB at most with the two models of 4 billion
parameters. How long the first search of a folder takes with 4 texts for each request has not been measured again.

The answers did not follow. With this reranker, 6,000 characters and no check, 11 of 20 were right, 4 incomplete and 5
wrong, about 17 seconds each. The passage was given for 15, and in 3 of the 12 where it came first the model still missed
it. Other things that did not help: an instruction for the small reranker, the chat model as the judge (good with the
tuning questions, little with the forty), and a first search that the model reads before it writes what to search for (26
of 29 against 25, and 34 of 40 against 35).

**A hosted model for the AI steps** was measured on the same day: `gpt-4o-mini` for the three
AI steps, with the local search models above, 16,000 characters, and the check of the citations for the first time. It took
12 seconds and US$ 0.0014 a question. The search models took 4.8 GB at most.

| Of 20 answers | `Qwen3-4B`, 6,000 characters, no check | `gpt-4o-mini`, whole template |
| --- | --- | --- |
| Right | 11 | 10 |
| Incomplete | 4 | 3 |
| Wrong | 5 | 3 |
| Says that the documents do not have it | 0 | 4 |

The goal of 14 is not reached, and a hosted small model does not reach it by itself. The two columns are not the same
setup, and 20 questions are too few to tell 10 from 11. What the run shows:

- With the right passage first, 9 of 12 were right. In the other 8 questions, 1 was right.
- In 2 of the 4 refusals the right passage came first. In the other 2 it was not given.
- The check called the 3 wrong answers "supported". It compares an answer with the passages that the answer names, and
  does not see that a better passage was left out.
- One answer came in Spanish to a question in English.

**The workflow changed after that**, on the same day, by decision of the owner: the model is not the problem. A step
wrote what to search for without seeing the documents, the search ran once, and the answer had to do with what came. Now
the workflow lists the contents of the folder, and an AI step chooses up to five sections from them. A step opens those
first. When the check finds no answer, a step reads on without the passages that were read, and the workflow answers and
checks again. These are three more steps and not a loop, as a step with two connections runs only when both are active.

Before any model was asked, the tuning questions gave the best that this can do: with the right section chosen, and no
model in the search, the passage is given for 29 of 29 and is among the first three for 28. By words alone it is given
for 16.

`Qwen3-4B` does not choose that well. Of 29 tuning questions it chose the right page for 12 from the full contents
(24,500 characters, two of them failed for lack of memory) and for 10 from the pages and their titles (7,800). It chooses
the same few pages for many questions. What it does well is to write the names that the documents use. So with a reranker
the choice is only one more thing that the reranker reads. A hosted model was not measured in this workflow.

The whole workflow then ran with the three local models, `Qwen3-4B`, `Qwen3-Embedding-0.6B` and `Qwen3-Reranker-4B`, on
the first 20 tuning questions:

| Of 20 tuning questions | |
| --- | --- |
| The right passage is given / comes first | 18 / 17 |
| Right | 15 |
| Incomplete | 3 |
| Wrong | 2 |

It takes about 40 seconds when the first try is enough and 75 when it reads on, and 5.0 GB at most. The workflow before
this one, with the same reranker, gave the passage for 18 of these 20 and put it first for 14. Its answers to them were
not measured, so the gain in the answers is not known. These are the questions that the workflow is adjusted with: the
exam was not run. The second try changed during the run, and the answers of the first 18 questions come from its first
version, where the model chose the same sections again 4 times of 4. In the only question where the final version read on,
it turned "the documents do not say" into a wrong answer that the check accepted.

The errors show a limit of the questions too. They were written to avoid the words of the documents, and some became
riddles: "my rules" for what the documents call templates, when they have another thing called rules. A person who uses
the app would say its names. They stay as they are until the owner decides.

**The choice of the models was made again**, on 2026-12-30, after the owner tried the app. The search models were in
Settings, WEE put a sentence before the question of one family of models without saying it, and every template named a
hosted model. Nothing in a workflow or in its run said why two computers found different passages, and a server that was
off changed the search in silence. Now each model is chosen in **Run**, or named in the step, and is in the record. WEE
adds no text and chooses no model. A chosen model that does not answer stops the run. The search itself did not change,
so the numbers above hold.
