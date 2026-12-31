# AGENTS.md — Workflow Execution Engine

This file is a map, not a manual. It exists so a coding agent (or a human) can open this repo cold and
know where to look. It should stay short — if it grows past ~150 lines, cut it back and push detail into
the doc it points to.

## What this project is

**Describe it. Run it. Improve it.**

WEE is an open-source, local-first platform for creating, running, observing, evaluating, and improving engineering workflows.

Models execute AI steps, and AI authoring proposes reviewable definitions without granting permissions or starting runs. Workflows combine
AI steps and sandboxed tools. In YAML, the `worker:` field points to an AI step's versioned definition.

## Read in this order

1. [docs/CONSTITUTION.md](docs/CONSTITUTION.md) — the laws (PRIN-01..10). Binding, changes rarely, only via
   a recorded ADR.
2. [docs/VISION.md](docs/VISION.md) — why the project exists, positioning, business model. Non-normative.
3. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — the as-built/as-planned component map and execution
   lifecycle, as diagrams. Non-normative; when it drifts from `core/`, the code wins — fix the diagram.
4. [docs/spec/README.md](docs/spec/README.md) — the testable **what**: one file per capability, `REQ-*`/
   `NFR-*` IDs, EARS-format requirements. This is the source of truth on behavior; prose docs defer to it.
5. [docs/ROADMAP.md](docs/ROADMAP.md) — the **when** and the project's resumable state. **Read its
   `Current state` line first** — it names what is delivered and what is next. Do not start a milestone
   whose predecessor isn't checked off and verified. [docs/PRODUCT-PLAN.md](docs/PRODUCT-PLAN.md) holds
   its full backlog and gates.
6. [docs/PHASE-2-PLAN.md](docs/PHASE-2-PLAN.md) — the Phase 2 playbook (M2.x) and its verification history.
7. [docs/EXECUTION.md](docs/EXECUTION.md) — history only: the Phase 1 playbook (M1.0–M1.15). Read it for
   why an old decision was made, not for what to do next.
8. [docs/adr/](docs/adr/) — irreversible decisions (language/runtime, serialization, content-addressing,
   contract validation, model-provider integration, event-log hash-chain). A pinned ADR is not
   re-litigated mid-implementation.
9. [docs/glossary.md](docs/glossary.md) — product terms and their YAML names.
10. [.claude/skills/agent-harness-design/SKILL.md](.claude/skills/agent-harness-design/SKILL.md) —
   harness-design principles this AGENTS.md/CLAUDE.md setup itself follows (source: Anthropic + OpenAI,
   2026). Invocable directly as a Claude Code skill. The decision to structure docs this way is
   [ADR 0001](docs/adr/0001-harness-oriented-docs.md).

## Process laws (binding — see CONSTITUTION.md §Process laws for the full text)

- Milestone-driven, sequential. No skipping ahead.
- Commit by logical unit of work, not by milestone squash and not by file: prefix milestone-scoped commits
  `M<phase>.<n>: <summary>`; a fix or chore found along the way gets its own conventional prefix (`fix:`,
  `chore:`) instead.
- Never invent scope — if ROADMAP/spec don't ask for it, it doesn't belong in the current phase.
- Every user-requested product/code change must be checked against the active milestone before
  implementation. If it is not already covered, first propose adding it to the active execution plan (or
  explicitly classify it as a narrow bugfix/chore) and wait for the owner's scope decision.
- Irreversible or contested choices get an ADR before they're pinned.
- Third-party dependencies are vetted (PRIN-07) before entering `go.mod` — findings + recommendation
  presented, decision is the project owner's, never a unilateral swap.
- Every requirement carries a stable `REQ-*`/`NFR-*` ID; milestones and acceptance tests cite the IDs they
  deliver/verify.

## UI verification

- Before committing UI changes or reporting them ready, run the full UI check from `ui/`: use the Node
  and pnpm versions in [UI CI](.github/workflows/ui.yml), then run `pnpm install --frozen-lockfile`,
  `pnpm lint`, `pnpm typecheck`, and `CI=true pnpm test`. Report any check that could not run.
- After a push, verify the UI workflow result for the exact commit SHA before calling CI green. Report
  local results and GitHub Actions results separately.

## Product language (PRIN-04)

Write for the person running or building a workflow. Use familiar terms and explain serialized names
where readers encounter them. Keep existing YAML keys and public APIs compatible.

## What wee does not do — see CONSTITUTION.md for the reasons

A chat product · a database or service that search depends on · teams/billing/marketplace · a loop without
a limit · a promise that a model answers the same twice.

Later priorities include a bounded QLoRA experiment. Follow the approved milestone order in ROADMAP.
A proposed reorder needs an owner decision before work starts.

## Repo layout

`core/` (Go engine) · `cli/` (`wee` binary) · `sdk/` (Go authoring SDK) · `ui/` (React/TS, client of the
event stream) · `schemas/` (JSON Schema, draft 2020-12 — language-neutral source of truth) · `examples/`
(demo workflow definitions) · `docs/` (everything above).
