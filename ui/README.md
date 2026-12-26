# ui — visual workspace

The workflow engine's visual builder: a single-screen React app that reads and writes the **same
canonical YAML/JSON** the Go engine, CLI, and SDK use — a third door into the same room, never a second
source of truth (PRIN-02, REQ-UI-01).

## Layout

One workspace with workflow tabs, run tabs, and a home screen when no workflow is open.

- **Canvas** (center) — the workflow graph as a React Flow diagram. Drag nodes, draw dependency edges.
- **Inspector** (right, on demand) — select a node or use **Details** to view workflow metadata and its limits.
  Edited AI steps are checked against `schemas/worker.schema.json`, the exact file the engine validates
  against (imported via the `@schemas` alias, never hand-copied).
- **Review** (right, while a run waits) — the change to approve, reject, or send back, in the place of the
  Inspector. Closed, it waits on the card of its step.
- **Run activity** (bottom) — one line that says how the run goes, or leads to History. It opens only when
  requested.
  Timeline places each step on the run's time and shows its output. Logs shows filterable recorded events.
  Metrics shows cost, time, tokens, reused results and problems, by step. History opens previous executions, including after the service restarts.
- **⌘K command palette** — export, validate, add nodes, jump to a node. Rename the selected tab by double
  click, F2, or its rename button. Help opens the guided tour.
- **Keyboard** — Esc closes or goes back one level (`useEscape`), arrows move inside any element marked
  `data-arrows`, and Alt/Option + 1 to 5 opens a view. `?` lists the shortcuts.
- **Settings** — model providers, source connections, run defaults, notifications, and the server address.
- **Run** (header row) — opens required inputs when the workflow declares them. Run posts the
  imported file to `POST /api/run` and watches the returned execution over WebSocket (ADR 0010). Unlike the
  browser's `EventSource`, `WebSocket` never auto-reconnects — a dropped connection ends the watch.

## Zero-drift round-trip

Import a Core YAML/JSON workflow, edit it on the canvas, export it back — the definition is semantically
identical, differing only in formatting. Node positions the canvas adds are kept strictly UI-side and never
enter the exported file. This is enforced by tests in `src/core/roundtrip.test.ts`, including the actual
`examples/pr-review/workflow.yaml` the engine ships.

## Inspect an evaluation report

Open **Evaluations** in the workspace and use **Open report** to read a local JSON file. Download the
version 1 JSON Schema using **Report schema**. An external trainer or evaluator can emit this format
without a new WEE endpoint. The UI reads the file in memory and does not upload its contents.

- Use report cases for the same labeled test set across candidates. Use unique case and model IDs.
  Labels are `A` (supported and actionable), `B` (unsupported or non-actionable), and `C` (insufficient
  context). Missing or skipped results remain visible in the denominator. A result can carry latency,
  tokens, inference cost in USD, and a measured decision score. Omit unmeasured values.
- Use `dataset` for split counts and externally checked group overlap or duplicates. Use `training` for
  an adapter's actual logs, checkpoint, duration, memory, and separate training cost. Each is optional.
- Use `routing` to compare the local candidate with a fallback. Provide the score semantics and, if
  selected on validation, the threshold. The UI simulates the policy on the report's labeled cases
  and always routes C or unusable responses to fallback. Changing the slider applies no run or model
  change. Savings are a comparison against all-reference inference and require both costs for each case.
- Optional case trace IDs open the source execution on the configured WEE server. Keep case input and
  annotation text sanitized before creating a report. Fixture and recorded source types are identified
  in the workspace header.

The frontend reads reports only. The evaluator and dataset producer remain part of the M2.14 plan.

## Develop

```sh
pnpm install
pnpm dev          # Vite dev server
pnpm test         # vitest (round-trip, store, schema, validate)
pnpm typecheck    # tsc -b --noEmit
pnpm build        # tsc -b && vite build
```

## Structure

- `src/core/` — the canonical model, serialization, canvas↔model mapping, structural validation, and the
  live-execution reducer (`live.ts`: events → node status/timeline/cost, framework-free). Pure logic, no
  React, fully unit-tested — the REQ-UI-01/UI-02 heart.
- `src/store.ts` — the zustand workspace store (the graph + meta *is* the workflow being edited).
- `src/liveClient.ts` / `src/liveStore.ts` — the `wee serve` WebSocket client and the zustand slice wiring it
  into `core/live.ts`'s reducer. A separate store from `store.ts` on purpose: one is the definition being
  edited, the other is a view of an execution happening elsewhere (REQ-UI-02, PRIN-02).
- `src/schemas.ts` — imports and dereferences the engine's JSON Schemas that check edited definitions.
- `src/components/` — Canvas, Inspector, Timeline, Toolbar, CommandPalette, WorkflowNode, StepPicker, ToolForm.
