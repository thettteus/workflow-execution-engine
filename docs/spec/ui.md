# Spec — Interface (Commercial Client)

**Prefix:** `REQ-UI` · **Status:** DRAFT (delivery M1.11 → M1.15, approval surface REQ-UI-06 in M2.5,
experience track REQ-UI-07..19 + NFR-UI-01..02 in M2.9–M2.12, guided UX REQ-UI-20..25 in M2.15, workflow library and guided product REQ-UI-26..29 and editor and home REQ-UI-37..42 and REQ-UI-44..64 in M2.18, REQ-UI-65..69 in M2.22, REQ-UI-70 in M2.23, human review REQ-UI-30..31 in M2.19, local models REQ-UI-32..33 in M2.20) · **Principles:** PRIN-02, PRIN-06 ·
**Decisions:** ADR 0015 (shell & visual system), ADR 0013 (connections), ADR 0014 (notifications) ·
**Implementation:** `ui/` (React + TypeScript)

The interface is **not** the product — it is the best client of the Core. It consumes the same event
stream as `wee run --json` (via `wee serve`), and is never a second source of truth. A workflow built in
the UI exports to the canonical format and runs unmodified via `wee run`, and vice versa.

## UI/UX laws (normative for all interface work)

> Amended by [ADR 0015](../adr/0015-ui-shell-and-visual-system.md) (2026-07-21): the visual stance moved
> from "precision by subtraction / no gradients or motion" to **"expressive, disciplined."** The guardrails
> in the last two laws are the hard limits that bound "expressive" — they are not negotiable.

- **Expressive, not decorative.** Depth (elevation), restrained gradients on key surfaces, and *purposeful*
  motion (state transitions and feedback, never idle or looping animation) make the product read as premium
  — anchored to Linear, Vercel, Figma, Raycast, GitHub. It must still read as a developer tool a CTO trusts,
  not a consumer AI product: expressive by craft, not by noise.
- **One workspace, many documents.** Canvas, inspector, timeline, logs, metrics, and history are one
  workspace with no page navigation — but the workspace may hold multiple open workflow documents as tabs
  (REQ-UI-09), the way an editor holds files.
- **Every click answers a question.** No decorative panels; every panel reduces uncertainty. Maximum
  information is delivered by hierarchy and progressive disclosure, never clutter.
- **Keyboard-first.** The command palette (⌘K) is the interaction spine; every primary action is reachable
  without the mouse. Instant interactions, minimal loading.
- **Progressive disclosure.** A beginner runs a template immediately; an advanced user customizes every
  Worker.
- **Themeable, with redundant signals.** Light and dark themes come from one semantic token layer, both
  meeting contrast AA; status is conveyed by color *and* icon *and* label — never color alone (REQ-UI-07,
  REQ-UI-13).
- **Accessible and fast are non-negotiable.** WCAG 2.1 AA (NFR-UI-01) and the performance budget (NFR-UI-02)
  bound every visual choice; `prefers-reduced-motion` is honored; there is no silent telemetry or phone-home.

### REQ-UI-01 — Visual builder over the canonical format
The UI shall provide a drag-and-drop graph builder (React Flow) that exports directly to the canonical
workflow format — no proprietary format, round-trippable with `wee` (byte-identical content hash).
- When importing or arranging a workflow, the canvas shall group connected steps by dependency,
  keep parallel branches visible, and support undo for explicit rearrangement. Canvas layout
  shall leave workflow serialization and execution order unchanged.
- **Delivered by:** M1.11 — a single-workspace React Flow builder (`ui/src/components/Canvas.tsx`) over the
  canonical model (`ui/src/core/`). The canvas's only addition, node positions, is kept strictly UI-side
  (`fromGraph` drops it), so a round-trip is semantically lossless — differing only in formatting, hence the
  same canonical content hash. Edited AI steps are checked against the engine's own
  `schemas/*.json` (imported, not hand-copied). **Verified by:** `ui roundtrip.test.ts` (model → canvas →
  model is identity; a full import → canvas → export → import cycle is lossless; the shipped
  `examples/pr-review/workflow.yaml` re-exports identically), `ui store.test.ts` (import→export preserves
  the workflow), `ui schemas.test.ts` (checks bound to the real schemas). The full `wee run` of a UI-exported
  file is a cross-tool/manual check (needs both toolchains); the exported text is proven a valid canonical
  definition by the round-trip against the engine's own shipped example.

### REQ-UI-02 — Live execution as a pure event consumer
While an execution runs, the UI shall render node status, data flow, and artifacts live, driven solely by
the `wee serve` event stream (HTTP + WebSocket) — parallel lanes visible (the flagship's three reviewers),
cache hits visually distinct.
- **Delivered by:** M1.12 — `core/server` streams `domain.Event` over WebSocket (`GET
  /api/executions/{id}/events` upgrades the connection), one JSON frame per event, the same encoding `wee
  run --json` emits; `POST /api/run` starts a run and `GET /api/executions` lists recorded/in-flight ones.
  The transport is `github.com/coder/websocket` (see [ADR 0010](../adr/0010-websocket-transport.md),
  superseding [ADR 0009](../adr/0009-live-event-transport.md)'s initial Server-Sent Events choice — the
  project owner asked to match this requirement's "HTTP + WebSocket" wording literally). The UI's
  `src/core/live.ts` folds the identical event sequence `core/engine` emits (`WorkerStarted` →
  `CacheHit`/`CacheMiss` → `ArtifactCreated` → `WorkerFinished`, or a terminal `Failure`) into per-node status
  (`pending`/`running`/`succeeded`/`failed`/`cached`), rendered as: a status-colored node border + badge
  (`Canvas.tsx`/`WorkflowNode.tsx`, cached distinct from succeeded), animated edges into a currently-running
  node, a Gantt-style timeline with parallel lanes and a live running-cost ticker (`Timeline.tsx`), and
  artifacts/logs filling in as their events arrive. `src/liveClient.ts` wraps the browser's built-in
  `WebSocket`; `src/liveStore.ts` is the zustand slice components read. Unlike `EventSource`, `WebSocket` does
  not connect again by itself (see ADR 0010's Consequences); since M2.18 the UI does it (REQ-UI-56).
- **Verified by:** `core/server` (`server_test.go`: replay-then-close-on-terminal, live tailing of events
  appended after connect, list/audit derive state from the log, CORS on the plain-JSON routes, `POST
  /api/run` wiring and its 501 when unconfigured — all dialed with `coder/websocket`'s own client); `cli/cmd`
  (`serve_test.go`: the command is registered, and the exact closure `wee serve` hands the HTTP layer runs a
  real tool-backed workflow to completion in the background); `ui` (`core/live.test.ts`: the event-to-status
  fold, cache-hit distinction, Gantt bar math; `liveClient.test.ts`: the WebSocket wrapper against an
  injectable fake `WebSocket` — including the http→ws / https→wss URL rewrite and the no-auto-reconnect
  `onDone` semantics — and `startRun` against a mocked `fetch`; `liveStore.test.ts`: the zustand wiring,
  including stream teardown on re-watch/disconnect; `App.live.test.tsx`: a full folded run rendered
  end-to-end — node status badges, the cost ticker, artifacts, and logs, plus the cache-hit-distinct case).
  Manually verified end-to-end twice: once against the SSE implementation, then again after the WebSocket
  swap — `wee serve` and the Vite dev server run simultaneously, and a real cross-origin WebSocket handshake
  carrying `Origin: http://localhost:5173` (a standalone Go client using the same vetted `coder/websocket`
  library, dialed against a live `wee serve` instance) receives a `101 Switching Protocols` response and the
  full event stream, closing with `StatusNormalClosure` on `ExecutionFinished`.

### REQ-UI-03 — Inspector
When a node is selected, the UI shall show its goal, contract, validation result, resolved context (what
the Worker actually saw — REQ-CTXPOL-03), inputs, artifacts, metrics, and cost — without modal chaos.
- **Delivered by:** M1.13. **Verified by:** `ui/src/components/Inspector.test.tsx` (incl. the test named for
  this requirement) plus manual verification against `examples/pr-review` with a real provider key
  (`docs/EXECUTION.md`'s M1.13 notes). The richer `GET /api/executions/{id}` this needed is covered by
  `core/server`'s `TestAuditExposesWorkflowAndWorkers`/`TestListAndAudit` and
  `core/registry`'s `TestWorkersResolvesEveryNodeReference`/`TestSnapshotPinsDefinitionHashesForReplay`.

### REQ-UI-04 — Artifact viewers
The UI shall render artifacts by type: diff, markdown, JSON, files, images, reports (REQ-ARTIFACT-03
supplies the type). Known structured outputs shall use semantic views: generated source as highlighted
code, review results as findings, and scored analysis as charts; bounded raw and tree views remain
available as fallbacks.
- **Delivered by:** M1.13; refined in M1.15. **Verified by:**
  `ui/src/components/ArtifactViewer.test.tsx` (one case per `domain.ArtifactType`, plus generated-code and
  risk-report cases) and the manual run in `docs/EXECUTION.md`'s M1.13 notes.

### REQ-UI-05 — Metrics & templates
The UI shall surface the metrics of REQ-METRIC-01/02 (cost, usage, value proxies, cache hit rate) and ship
a curated gallery of ready-to-run, read-only workflows (listed in REQ-UI-36). Advanced examples may remain in source without being advertised as beginner-ready templates.
- **Delivered by:** M1.14; curated and refined in M1.15. **Verified by:** `ui/src/components/MetricsPanel.test.tsx`,
  `ui/src/components/HistoryTable.test.tsx`, `ui/src/components/TemplateGallery.test.tsx`, plus manual
  verification against a real run (`docs/EXECUTION.md`'s M1.14 notes: gallery → import → run →
  Metrics/History, end to end, zero console errors).

### REQ-UI-06 — Human approval checkpoint
While an execution is waiting at a mutation checkpoint, the UI shall show the proposed diff, affected
paths, checkpoint status, and remaining budget, and shall require an explicit Approve or Reject command;
closing or reconnecting the client shall preserve the pending state and shall never imply approval.
- **Rationale:** review and proposal can be automated, but repository writes need informed human control
until a user deliberately opts into unattended execution.
- **Delivered by:** M2.5 (Safe Mutations; M1.16 superseded — see PHASE-2-PLAN.md historical status).
  **Verified by:** `ui/src/components/ReviewPanel.test.tsx` (pending checkpoint details and
  decision controls, since M2.19), `ui/src/core/live.test.ts` (paused reducer state),
  `ui/src/liveStore.test.ts` (approval client wiring).

---

## Experience track (M2.9 / M2.10 — see [ADR 0015](../adr/0015-ui-shell-and-visual-system.md))

The requirements below turn the functional interface into the professional, "inevitable" product bar the
owner set: a polished, themeable, guided, information-dense shell that a developer, SM, PO, PM, or CTO
notices and adopts on sight. They implement ADR 0015 (shell & visual system) and ADR 0013 (connections
surface); notifications are specified separately in [notifications.md](notifications.md).

### REQ-UI-07 — Design tokens & light/dark theming
The UI shall render from a single semantic token layer (color, elevation, radius, motion, spacing) and shall
provide light and dark themes selectable by system preference and by an explicit toggle, both meeting WCAG
contrast AA.
- **Rationale:** ADR 0015 — one place to restyle; removes the hardcoded-hex/duplicated-color debt; theming
  is table stakes for a professional developer tool.
- **Delivered by:** M2.10. **Verified by:** `useThemeMode`, `index.css` semantic tokens, toolbar theme
  toggle, `pnpm --dir ui typecheck`, `pnpm --dir ui test`, `pnpm --dir ui build`.

### REQ-UI-08 — Canvas surface & initial node layout
The UI shall render the graph on a themed dot/grid "whiteboard" surface legible in both themes, lay out an
imported workflow with readable spacing, place a newly added node without overlapping existing nodes, and
offer an explicit re-layout action.
- **Rationale:** ADR 0015; fixes the inventory finding that palette-added nodes stack at a fixed point. The
  grid is functional spatial orientation, not decoration.
- **Delivered by:** M2.10. **Verified by:** `Canvas.tsx`, `store.test.ts` non-overlap + 200-node relayout
  cases, `pnpm --dir ui test`.

### REQ-UI-09 — Multi-document workspace tabs
The UI shall let a user open multiple workflow documents as tabs within the one workspace, create or open a
new document from a "+" affordance, show an unsaved-edit indicator per tab, and require confirmation before
closing a tab with unsaved edits or a running execution — without introducing page navigation.
- **Rationale:** ADR 0015 refines "one workspace"; distinct from the execution/run tabs, which continue to
  track watched executions.
- **Delivered by:** M2.10. **Verified by:** `WorkspaceTabs.test.tsx` (unsaved edits, a run that goes on),
  `store.test.ts` document/dirty-state case.

### REQ-UI-10 — Command palette as the interaction spine
The UI's command palette (⌘K) shall expose every primary action — run, cancel, open/create document,
settings, templates, theme toggle, add connection, jump to node — with icons and keyboard-shortcut hints, so
the product is fully drivable from the keyboard.
- **Rationale:** the keyboard-first law; the inventory found the palette limited to three static groups with
  no contextual actions.
- **Delivered by:** M2.10. **Verified by:** `CommandPalette.test.tsx`, `pnpm --dir ui test`.

### REQ-UI-11 — Expand-to-modal editing with markdown
For editable long-text fields (objective, constraints, rules, success criteria), the UI shall provide an
expand-to-modal editor supporting plain text and markdown that edits the **canonical value**, so the
round-trip content hash stays byte-stable (REQ-UI-01 preserved).
- **Rationale:** the owner's ask for decent editing space; the modal must edit the canonical value, never a
  reformatted copy, or it would break the content hash.
- **Delivered by:** M2.10. **Verified by:** `WorkerEditor.test.tsx` modal canonical-edit round-trip,
  `pnpm --dir ui test`.

### REQ-UI-12 — Information density & KPI surface
The UI shall present execution and cross-execution KPIs (cost, tokens, duration, cache-hit rate, retries,
contract violations, failures, savings — REQ-METRIC-01..03) as a scannable, dashboard-style surface with the
primary figures prominent and detail behind progressive disclosure, staying bounded and readable.
- **Rationale:** the owner's ask for maximum, clear information; density must serve scanning via hierarchy,
  not become clutter (ADR 0015 guardrail).
- **Delivered by:** M2.10. **Verified by:** `MetricsPanel.tsx`, `pnpm --dir ui test`.

### REQ-UI-13 — Centralized status/signal system
The UI shall derive every status badge, dot, border, and chart color from one status module mapping each
status to a color token, an icon, and a label, and shall convey status by color **and** icon **and** label,
never color alone.
- **Rationale:** ADR 0015; the inventory found the status→color map duplicated across ~5 files; redundant
  encoding makes the system color-blind-safe and pilotable at a glance ("sinaleiros").
- **Delivered by:** M2.10. **Verified by:** `core/status.test.ts`, `WorkflowNode.tsx`, `Timeline.tsx`,
  `Toolbar.tsx`, `RunTabs.tsx`, `Inspector.tsx`, `pnpm --dir ui test`.

### REQ-UI-14 — Guided first-run onboarding
When the workspace is empty, the UI shall guide a first-time user from empty state to a first successful run
— a clear path to import or pick a template, configure inputs/provider/budget, and run — and shall keep the
first-encounter concept explainers (Contract, Context Policy, Artifact, Node Cache) reachable in context. Since
M2.18 the step panel explains them in a line beside the fields they name, and Help lists them.
- **Rationale:** the owner's ask that the UX invite and guide the user; the inventory found empty states but
  no proactive first-run path.
- **Delivered by:** M2.10. **Verified by:** empty-state onboarding in `Canvas.tsx`, in-app help in
  `App.tsx`, `pnpm --dir ui test`; manual first-run walkthrough remains part of the M2.10 visual/live
  sign-off.

### REQ-UI-15 — In-app docs & help, versioned
The UI shall provide in-app access to help/docs (concepts, quickstart, glossary) reachable from a persistent
affordance, versioned to the running binary so the docs never drift from the behavior they describe.
- **Rationale:** the owner's ask that docs be accessible to users; the inventory found no in-app docs access
  (deliberately deferred until a docs-serving mechanism existed — this requirement supplies it).
- **Delivered by:** M2.10. **Verified by:** persistent Help affordance/modal in `App.tsx`/`Toolbar.tsx`,
  `pnpm --dir ui typecheck`.

### REQ-UI-16 — Connections & settings clarity surface
The UI shall present Connections (REQ-CONN-01..06) through an "add connection" surface listing the available
integrations, showing each secret as set/unset with **Save** on first set and **Update** once set plus
**Clear**, and shall never render a stored secret value.
- **Rationale:** the owner's ask for a clearer settings/connections experience; enforces REQ-CONN-04 /
  NFR-SEC-01 in the interface.
- **Delivered by:** M2.9. **Verified by:** `SettingsModal adds provider connections from presets...`,
  `SettingsModal starts clean without expanded provider/env-var rows`.

#### M2.10 visual refinement
The Settings modal shall group addable integrations into separate accordions instead of a single global
select: **Model providers**, **Change sources**, and a **Notifications** section reserved for M2.11 delivery
channels. Each category exposes its own add buttons so provider/source/notification choices are visually
scannable before anything is added.
- **Delivered by:** M2.10/M2.11. **Verified by:** `SettingsModal.test.tsx` confirms separate Model
  providers, Change sources, and Notifications sections and no global connection preset select;
  `pnpm --dir ui test -- SettingsModal`.

#### M2.18 visual refinement
Settings shall show one section at a time, chosen from a list that names all of them. Each connection shall be
one line with its name, address, and whether its key is set, and open to its fields when selected; one just
added shall start open. An on/off setting shall be a switch, and a setting that depends on another shall show
only while that one is on. The Orchestrator shall open Settings on the section the user picked. Closing Settings
shall save what was edited, a typed key included. When something cannot be saved, Settings shall stay open and
say what. A save shall be confirmed only once everything is saved, keys included, beside what was saved and on the
button. The confirmation shall give way to "Unsaved changes" at the next change. The browser shall not be offered a
key field to fill, since closing would save what it put there.
- **Delivered by:** M2.18. **Verified by:** `SettingsModal.test.tsx`, `WorkspaceDialog.test.tsx`,
  `Orchestrator.test.tsx`.

### REQ-UI-17 — Per-node model/deterministic transparency on the canvas
The UI shall show, for every node on the canvas, whether it is model-backed (a Worker) or deterministic (a
Tool node), using the centralized status/signal module (color **and** icon **and** label, color-blind-safe
per NFR-UI-01), so the model/deterministic boundary is legible without opening a node.
- **Rationale:** the owner's ask that it be evident whether a node uses a model; derived structurally from
  `Node.Worker` vs `Node.Tool` (REQ-WORKER-01/04), no new event type.
- **Delivered by:** M2.12; card, shape, icon and label since M2.18. An AI step is a rounder card in the
  opposite tone of the theme, dark on light and light on dark, with a round icon and its model. A tool step is a
  card in the tone of the panels, with a square icon colored by kind of tool, and says what it does or what it
  still needs. Steps shall stand out from the canvas in both themes. **Verified by:** `App.live.test.tsx` canvas kind-label case; `core/steps.test.ts`.

### REQ-UI-18 — Model identity in the Inspector
When a model-backed node is selected, the Inspector shall show the Worker's name (`id`), `version`, and
`description` (REQ-WORKER-08), plus the resolved model as provider and model id (REQ-MODEL-01); when a
deterministic tool node is selected, it shall show that the step is a tool rather than a model, plus the tool
name and, for a run, its version.
- **Rationale:** the owner's ask for "which model, name/version/description" per node; reads the existing
  `Worker.model` and the new `Worker.description`.
- **Delivered by:** M2.12. **Verified by:** `Inspector.test.tsx` model-backed and deterministic identity
  cases (including the recorded Tool version).

### REQ-UI-19 — Displayed model identity reflects the resolved run
The model identity shown per node shall be the model resolved for the execution after connection/base-URL
resolution (REQ-CONN-01..06), consistent with the frozen snapshot (REQ-EVENT-04), so what the UI displays
matches what actually executed rather than only an authored default.
- **Rationale:** PRIN-02 (observable) — a displayed provider/model that differs from the resolved connection
  would be a misleading surface; ties the transparency to the audit record.
- **Delivered by:** M2.12. **Verified by:** `core/audit.test.ts` frozen Worker/Connection resolver;
  `Inspector.test.tsx` resolved-vs-authored model case; `replay.TestAuditExposesFrozenConnectionRefs`.

### REQ-UI-20 — Actionable first-use canvas
When the canvas has no workflow steps, the UI shall explain the flow from inputs to results and offer
direct actions to browse templates or import a workflow file.
- **Delivered by:** M2.15. **Verified by:** `App.test.tsx` empty canvas template entry and last-tab close.

### REQ-UI-21 — Guidance from template to result
When a user browses templates or prepares a run, the UI shall show the applicable inputs and requirements.
When a run records results, the UI shall explain how to open them from the canvas or run activity.
- **Delivered by:** M2.15. **Verified by:** `TemplateGallery.test.tsx` requirements and retry,
  `RunInputsModal.test.tsx` required inputs, and `App.live.test.tsx` opens a step from run activity.

### REQ-UI-22 — Responsive workspace hierarchy
The UI shall group workflow actions separately from workspace utilities and keep workflow details and
run activity reachable on narrow screens in either theme.
Run activity shall be one line under the canvas: History before a run, then how the run goes, how many steps are
done, and what stops it or goes on with it. Only the user shall open it, close it, or change its tab. The
canvas already shows the run. The Inspector shall open when a node is selected or the user requests workflow details.
- **Delivered by:** M2.15. **Verified by:** `Toolbar.test.tsx` action groups, `App.test.tsx` idle layout
  and inspector controls, `App.live.test.tsx` the line of a run, and `liveStore.test.ts`
  audit completion after tab close. The full responsive and keyboard walkthrough remains pending.

### REQ-UI-23 — Workspace entry, tab labels, and guided tour
When all workflow tabs are closed, the UI shall show entry points for a blank workflow, import,
templates, and recorded runs. The UI shall let users rename a workflow tab without changing its
canonical definition and shall offer a dismissible tour that opens real workspace controls.
- **Delivered by:** M2.15. **Verified by:** `App.test.tsx` inline rename, last-tab close, and tour-to-settings.

### REQ-UI-24 — Recorded run access and provenance
When a previous run is opened, run activity shall display the recorded workflow's steps and outputs.
The UI shall explain where recorded events can be retrieved and expose the execution bundle download.
- **Delivered by:** M2.15. **Verified by:** `HistoryTable.test.tsx`, `Timeline.test.tsx`, `RunControls.test.tsx`,
  `core/server.TestListAndAudit`, and the container recreation proof in the execution plan.
- History shall list the newest run first, with when it started, and open a run from anywhere on its row.

### REQ-UI-25 — Local evaluation report inspection
When the user opens a compatible local evaluation report, the UI shall compare candidates on labeled
cases, show source identifiers, and disclose missing comparisons. When the report contains dataset,
training, or routing evidence, the UI shall show those values and identify simulations as such.
The UI shall read the report in the browser and shall not start training or apply a model change.
- **Delivered by:** M2.15 frontend slice. **Verified by:** `EvaluationWorkspace.test.tsx` report import,
  paired metrics, case provenance, missing results, invalid reports, and fallback simulation.

### REQ-UI-26 — Action-driven guided tour
When the user starts the tour, the UI shall highlight the real control for each step, anchor its guidance to
that control, and advance only when the user completes the step's action in the workspace: choose a
template, provide its connection or use the recorded demo (REQ-UI-27), start a run, select a finished step,
and open its result and cost. The tour shall be skippable and resumable, keep its position across a reload,
and be operable by keyboard and screen reader. It shall never perform the step's action for the user.
- **Rationale:** REQ-UI-23's tour describes controls in a dialog; a first-time user still has to find them.
  Anchoring and advancing on observed workspace state is application logic either way, so the tour is built
  on the existing store without a tour dependency.
- **Planned for:** the backlog (UX1.2). **Acceptance:** a new user completes template → run → result from the tour alone
  in a desktop and a mobile browser, with keyboard only, in both themes.

### REQ-UI-27 — Recorded demo run without credentials
When no model provider connection is configured, the UI shall offer a recorded demo: a shipped, previously
recorded execution of a catalog template that plays back its recorded events on the canvas at their recorded
pace. The UI shall label it as recorded, show its recorded outputs and cost, and dispatch no model or tool
call. A demo execution shall pass event-log verification, carry no secret, and be excluded from metrics,
evaluation cohorts, and dataset exports.
- **Rationale:** the fastest path to understanding the product should not require an API key or spend.
  Replay of recorded executions already exists in the engine; the demo reuses it.
- The server shall check the recording before it plays. The recording shall not become a run of the server, notify
  anyone or go to the assistant as the last run. The person can skip to its end.
- **Delivered by:** M2.25. **Acceptance:** on a fresh workspace with no connections, the demo plays to
  completion, its log verifies, and no outbound request is made.
- **Verified by:** `replay.TestReadBundleRefusesWhatWasChanged`, `server.TestTheRecordedRunOfATemplate`,
  `examples.TestTheRecordedRunIsOfItsTemplate`, `RecordedRun.test.tsx`, `liveStore.test.ts`, `RunControls.test.tsx`,
  `Timeline.test.tsx`, `NotificationCenter.test.tsx`.

### REQ-UI-28 — Workflow library
The UI shall list the saved workflows with name, version, last-run status, and last change, with search. It
shall create, open, rename, duplicate, import, export, and delete workflows, asking for confirmation before a
delete. Open tabs shall be restored after a reload, and a workflow with unsaved changes shall be marked and
never discarded without confirmation. Deleting a workflow shall not delete its recorded executions.
- The Orchestrator shall show saved workflows alongside recent executions and workspace settings.
  For a saved workflow, it shall show the next-run model and saved input count. Editing the workflow or
  saving its run setup shall persist those changes without starting an execution.
- The Editor shall open on startup. The Orchestrator shall show current activity and the
  latest finished runs (REQ-UI-44). Dashboard cards shall support pointer and keyboard reordering, with order
  saved in the browser for the current workspace.
- Before a delete, the UI shall say when GitHub watches use the workflow. A deleted workflow's open tab closes.
- **Delivered by:** M2.18. **Acceptance:** edit a workflow, reload the page, recreate the container with the
  same volumes, and reopen the workflow and its history unchanged. **Verified by:** `Orchestrator.test.tsx`,
  `App.test.tsx`, `TestLibraryLifecycleSurvivesRestart`.

### REQ-UI-29 — CLI and SDK reference in the product
A Docs view in the main navigation shall show the CLI and SDK references, built with the UI from the
repository's reference pages so they match the running binary (REQ-UI-15). When the user prepares a run or
inspects an execution, the UI shall offer the equivalent `wee` command to copy.
The view shall open on what WEE is and show one page at a time. One list shall hold the pages, the sections of
the open page, and a search over every section, and mark the section in view. A reference page shall start with
its commands or calls and what each one does.
- **Rationale:** experienced users move between the workspace, the terminal, and CI; the same action should
  be one copy away.
- The service builds the command, because it knows the file paths and the cost limit and cache mode in effect.
  The command runs the workflow as saved now. A run started from the terminal has no command to repeat.
- **Delivered by:** M2.18. **Acceptance:** every `wee` command and flag and every exported SDK name appears in
  its reference page (`cli/cmd/docs_test.go`, `sdk/docs_test.go`); a copied run command reproduces the run's
  inputs, budget, and cache mode from a terminal (`TestServeCommandRepeatsTheRun`); pages, links, and search
  (`core/docs.test.ts`, `DocsView.test.tsx`).

### REQ-UI-30 — Approval review
When an execution pauses at an approval checkpoint, the UI shall mark the paused node on the canvas as waiting
for a decision, bring it into view, and show a review panel beside the canvas. The panel shall show the
operation, the affected paths or request, the complete proposed change (a diff for file writes), and the
remaining budget, and shall offer approve, request changes with required feedback when the checkpoint has a
revision target and rounds remain, and reject with an optional reason.
- A new file shall open as it reads, Markdown rendered and code in its colors, and a changed one on its diff. The
  other view shall stay one press away. Nothing in the file shall run or load before it is approved.
- When a web request publishes a text, such as a review, the panel shall show that text as it reads, before the
  complete tool input.
- When the checkpoint offers an edit (REQ-RUNTIME-10), the person shall be able to change the proposed text in the
  diff (REQ-UI-58). The panel shall then say that the text is theirs and offer **Approve with my edits**.
- When the workflow is saved in the library, the panel shall offer to let the approval stand (REQ-RUNTIME-11). It
  shall name the one action that would no longer ask, and say when the text of a file would go unread.
- What the person typed or changed shall stay while they look at something else, until the review is decided.
- The question and its buttons shall stay on the screen while what is reviewed scrolls. On a low phone only the
  buttons stay, so that there is room to read. Once the review is decided, the canvas shall have its room back and
  stand where it was before.
- The panel shall stand where the settings of a step do. It shall open by itself when the run stops for it and
  close by itself once it is answered (REQ-UI-64), but shall not cover what the person is writing: a line over the
  settings, or a notification beside the assistant, then leads to it. Put aside, the review shall wait on the card
  of its step. On the page of a run it shall stand beside every tab. Run activity shall not carry it.
- An answered review shall say how it was answered before it leaves, or before the next one takes its place, with
  its buttons off meanwhile: a second click must not answer a change nobody read.
- **Rationale:** the M2.5 decision strip was easy to miss and truncated the change it asked about. Inside Run
  activity (M2.19) the review covered the canvas, moved the tabs of who was reading, and shared its place with the
  controls of the run (owner decision, 2026-12-25).
- **Delivered by:** M2.19; edits, and its place beside the canvas, in M2.18. **Verified by:** `ui/src/components/ReviewPanel.test.tsx`,
  `ui/src/components/DiffView.test.tsx`,
  `ui/src/core/notifications.test.ts`, `ui/src/liveStore.test.ts`, and a browser pass against `wee serve`
  (request changes, revised proposal, approve; see PHASE-2-PLAN.md M2.19).

### REQ-UI-31 — Decision history
For a live or recorded execution, the UI shall list every approval checkpoint with its node, operation,
decision, time, round, and feedback or reason, and say when a person approved with edits and when an approval of
an earlier run answered. History shall show a run that waits for a decision as waiting for a person.
- A run that ended because a person rejected a change shall say so, with their reason, in place of an error. It
  shall offer Re-run and not Resume, because the rejected checkpoint stays rejected.
- **Delivered by:** M2.19; edits and rejected runs in M2.18, with `Timeline.test.tsx`, `RunControls.test.tsx`,
  `live.test.ts`, and `server.TestSummarizeNamesARejectedChange`. **Verified by:** `ui/src/core/approvals.test.ts`, the recorded-run case in
  `ui/src/components/ReviewPanel.test.tsx`, `server.TestEventsReplaysEveryFinishedSegment`, and the same
  browser pass.

### REQ-UI-32 — Local models in Settings and run preparation
Settings shall offer the local model preset and, for a saved OpenAI-compatible connection, a check that
lists the models its server serves. Run preparation shall let the person keep the models the workflow
declares or choose one connection and model for the whole run (REQ-MODEL-07).
- **Delivered by:** M2.20. **Verified by:** `SettingsModal.test.tsx`, `RunInputsModal.test.tsx`,
  `Toolbar.test.tsx`, `liveStore.test.ts`, and the M2.20 browser proof.

### REQ-UI-33 — Worker model choice
The editor of an AI step shall offer the models that can be called now, grouped by the server or the provider that lists
them, and shall accept a typed `provider:model`. **Chosen in Run** shall be one of the choices and the first one of a new
step (REQ-MODEL-09). Each AI step on the canvas shall show the model that it names, with its provider on hover, or say
that Run chooses it.
- **Delivered by:** M2.20; the choice left to Run in M2.27. **Verified by:** `WorkerEditor.test.tsx`,
  `ModelPicker.test.tsx` and `Canvas.test.tsx`.

### NFR-UI-01 — Accessibility (WCAG 2.1 AA)
The UI shall meet WCAG 2.1 AA: full keyboard operation, visible focus, contrast in both themes, appropriate
ARIA roles/names, and honoring `prefers-reduced-motion`.
- **Rationale:** ADR 0015 hard guardrail; "well-regarded by companies / CTOs" is not credible without
  accessibility.
- **Delivered by:** M2.10 (with the M2.6 accessibility pass as the final gate). **Verified by:**
  `prefers-reduced-motion` token handling, added ARIA names for new controls, `pnpm --dir ui lint`,
  `pnpm --dir ui test`; manual WCAG/browser pass remains the final gate.

### NFR-UI-02 — Performance & density budget
The UI shall keep the canvas interactive at 200 nodes and keep dense KPI/observability surfaces responsive
during large outputs; no artifact or panel shall be able to expand the layout into unusability.
- **Rationale:** ADR 0015 hard guardrail; consistent with the M2.6 performance budget — density and
  expressiveness must not cost responsiveness.
- **Delivered by:** M2.10 (upheld by the M2.6 performance pass). **Verified by:** `store.test.ts` 200-node
  relayout guard, bounded KPI/detail surfaces, `pnpm --dir ui build`; browser performance profiling remains
  the final gate.


### REQ-UI-34 — Effective model and persistence
When a person changes the model of a saved workflow or an AI step, the UI shall save the choice and use it on the next run.
- **Delivered by:** M2.21.
- **Verified by:** `Inspector.test.tsx` and `Toolbar.test.tsx`.

### REQ-UI-35 — Guided run setup
When a person prepares a run, the UI shall show available local models, required inputs, and advice when a small model may struggle with the workflow.
The dialog shall open with the first input ready to type in, ask for inputs before anything else, name the pull request a
pasted link points to, and say next to **Run** what is still missing.
- **Delivered by:** M2.21; one column with the input first in M2.18.
- **Verified by:** `RunInputsModal.test.tsx`.

### REQ-UI-36 — Clear workspace tabs and curated templates
The UI shall label workflow and run tabs distinctly, keep remaining runs accessible after closing a workflow, and show first the complete workflows: Ask Your Docs, Deep Research, API Security Review, and Three Ways. After them come four read-only starters: First Review, PR Review, Change Risk, and Issue Triage. The UI shall list PR Review Autofix separately as an advanced
template. It shall say on the card of a template that runs a command or writes that it asks for approval.
- **Delivered by:** M2.21; starters set by REQ-ROUTE-17 in M2.17, First Review added in M2.25, and the complete workflows in M2.26.
- **Verified by:** `examples.TestPublishedTemplateCatalog`, `TemplateGallery.test.tsx`, and the browser walkthrough.

### REQ-UI-37 — Direct step editing on the canvas
The editor shall offer a visible, expandable control on the canvas to add an AI step or a tool step, and a
visible delete action on the selected step and in its settings. When a step is deleted, the UI shall remove
its connections and offer to undo. The UI shall let the person change an AI step's model on the step itself,
saved as REQ-UI-34 describes.
- **Rationale:** adding steps only through the command palette and deleting them only with a key press leaves
  the two most basic edits undiscoverable.
- **Delivered by:** M2.18. **Verified by:** `Canvas.test.tsx`, `store.test.ts`.

### REQ-UI-50 — Find a step by what it does
Every control that adds a step shall open one searchable list of actions in plain words (for example "Read a
file" or "Run a command"), grouped as AI, Files, Commands and web, and Git. A person shall be able to add a
step after another step, or inside a connection, which keeps the connection's condition. The new step shall
be selected, in view, and named after its action, and adding it shall undo as one edit.
- **Rationale:** a person knows what should happen next, not which tool ID and action name do it.
- **Delivered by:** M2.18. **Verified by:** `Canvas.test.tsx`, `core/steps.test.ts`, `store.test.ts`.

### REQ-UI-51 — The assistant names what it changes
Next to the message, the AI assistant shall state by name what the next request changes: one step, the whole
open workflow, or a new workflow. It shall say what stays as it is, let the person switch, and show the same
name on each sent request and on the button that saves. Selecting a step on the canvas shall make it what the
next request changes while the message is empty; leaving the step shall change nothing. When a request is about
one step, only that step can change (REQ-AUTHOR-07): the assistant shall not save a draft that goes beyond it,
and shall offer to ask again for the whole workflow.
- **Rationale:** a person must know what a request can change before they send it.
- **Delivered by:** M2.18. **Verified by:** `AssistantPanel.test.tsx`.

### REQ-UI-52 — Connections that explain the flow
The canvas shall arrange connected steps from left to right and continue a long workflow on the next row, in as
few rows as the window shows whole. Only a connection with a condition shall take more room than others. It
shall draw connections in right angles, around the steps whenever there is free space. A connection with a
condition shall say it on the line in plain words, for example "if approved". After a run, the canvas shall
show which connections the run followed, and mark the others and the steps it did not run without relying on
color alone. Pointing at a step or selecting it shall bring its connections forward and dim the others. A
connection that only hands over data, because other steps already set the order, shall appear with the steps
it joins and stay hidden otherwise.
- **Rationale:** a person must see why a step ran or did not without opening the YAML or the log. In a large
  workflow, many connections repeat an order the others already show.
- **Delivered by:** M2.18. **Verified by:** `core/route.test.ts`, `core/layout.test.ts`, `core/labels.test.ts`,
  `Canvas.test.tsx`.

### REQ-UI-53 — A canvas that opens readable
A workflow shall open whole when its steps stay readable, and otherwise at its first steps. The canvas shall
frame it again when the space changes height, unless the person moved the canvas. Zoom, show every step,
arrange, and add step shall share one bar, and the map shall appear only while a step is out of view. Steps
shall have readable names wherever the app shows them, with the ID one hover away.
- **Delivered by:** M2.18. **Verified by:** `Canvas.test.tsx`.

### REQ-UI-38 — Step settings panel
The step settings panel shall open on what the step does: the instructions of an AI step, or the action and
values of a tool step. Each other group of settings (model, what it reads, rules, answer, success criteria,
retries) shall be one line that says its current value and opens in place, and a group with something missing
shall say what and start open. What few steps need shall be under one "Advanced".
- The panel shall keep the step name, its actions, and Save in view while it scrolls. The name shall be edited
  in the title and stored as an ID that `${step.field}` references can use.
- A list, such as the rules, shall show each item in its own box. Every long text shall expand, and take its
  text from a local Markdown file read in the browser.
- When the run on screen includes the step, its outcome, output, model, and events shall be under **Result**,
  apart from **Setup**. The setup of a step that failed shall say so and open the reason.
- While an AI step has unsaved changes, the Editor shall say that a run uses its last saved version, or, for a new
  step that was never saved, that the workflow cannot run. The changes
  belong to that step only, even when another step uses the same definition, and stay with it when it is renamed.
- An AI step shall show what an edit changes before it is saved, and what another version changes before the step
  goes to it, as changes read in REQ-UI-39.
- **Rationale:** the panel showed every field and the last run's output at once, so setting up a step meant
  finding the one field that mattered.
- **Delivered by:** M2.18. A file fills the text in the expanded editor; it counts once applied. **Verified by:**
  `Inspector.test.tsx`, `WorkerEditor.test.tsx`, `AnswerFields.test.tsx`, `ContextPolicyEditor.test.tsx`,
  `App.test.tsx`.

### REQ-UI-39 — Step output viewer
When a step has an output, the step shall say so on the canvas, show the start of it when the card has room, and
open it in a dialog that names the step and shows the output type, the cost of an AI step, and duration. When
the canvas card shows part of an output, it shall say how much of it, such as "3 of 8 fields".
- The dialog, Run activity, and the step settings shall show an output the same way: Markdown rendered, a diff as
  a diff, a file a step wrote as that file, a folder as files and folders, and a command, file, or Git result as
  its text. The recorded JSON shall
  stay one press away.
- Each of them shall offer copy and download of what is on screen. A log entry shall offer copy too.
- Every change of text, in an output, a review, a log, an evaluation case, a step, a version, or a draft of the
  assistant, shall read as it does on a pull request: one box for each file with its name, state, and count of
  added and removed lines, line numbers, removed lines in red with `−`, added lines in green with `+`, and the
  changed words marked. A diff shall offer unified and split views where there is room for both.
- A log row shall show, before it is opened, a mark at its start that says it opens, the start of what it carries,
  and the number of lines folded, or of lines added and removed when it carries a diff. Retries in a row shall be
  one row with their count.
- The log of a run shall group its events by step, in the order the steps started, each group with the name, icon,
  and state of the step's card, its number of events, and its duration. The step that failed shall start open, and
  every step shall open or fold at once. Pointing at a group shall outline its card on the canvas, opening it shall
  bring the card into view, and selecting a card shall open its group. Where the canvas is not on screen, the group
  shall lead to it.
- **Delivered by:** M2.18. **Verified by:** `NodeArtifactPreview.test.tsx`, `ArtifactViewer.test.tsx`,
  `Timeline.test.tsx`, `RunLog.test.tsx`, `EventList.test.tsx`, `AssistantPanel.test.tsx`, `lineDiff.test.ts`.

### REQ-UI-54 — Workflow version history
The Editor shall list the saved versions of a workflow, newest first, with when each was saved, its short hash,
and its version, and show what the selected one changed from the version before it. The definitions of its AI
steps shall be part of what changed. The list shall open from the saved state in the header, from the file
actions, and from a change the assistant saved. A version that AI wrote shall have the request as its name and show
what the assistant said about it and the model. The list shall be able to show only those. Any version but the current
one shall offer to go back to it (REQ-CTRL-12), and the last change the assistant saved shall offer to undo it in the
conversation while nothing was saved after it.
- **Rationale:** every save keeps a version, but a person could not see them or tell one from the next.
- **Delivered by:** M2.18. Changes by AI and going back came with M2.23. **Verified by:** `VersionHistory.test.tsx`,
  `definitionChanges.test.ts`, `AssistantPanel.test.tsx`.

### REQ-UI-55 — What changed since it last worked
A failed run shall say, in one line, whether its workflow, AI steps, or inputs differ from the last earlier run of
the same workflow that succeeded, and open those changes and that run. When nothing differs, it shall say so. When
the workflow never succeeded before, it shall say nothing.
- **Rationale:** the first question about a failure is what changed. When nothing did, the cause is in what the
  steps depend on.
- **Delivered by:** M2.18. **Verified by:** `SinceItWorked.test.tsx`, `definitionChanges.test.ts`.

### REQ-UI-56 — Each workflow keeps its own place
Each open workflow shall keep its own run, the view of its panel and what is open and scrolled in it, its selected
step, its place on the canvas, and its undo history. Going to another workflow shall change all of it together,
and coming back shall find it as it was left. Runs of different workflows shall go on at the same time without
changing each other.
- The tab of each workflow shall say how its run stands, and whether AI is writing to it or left an unsaved draft.
- A reload shall bring back each workflow's run, panel, selected step, and place on the canvas, and go on
  following a run that is still going.
- If the connection to the server drops, then the UI shall say so, keep what is on screen, and connect again by
  itself.
- **Rationale:** a person who works on two workflows at once must never lose their place in one because they
  looked at the other, or read the status of one as the status of the other.
- **Delivered by:** M2.18. **Verified by:** `sessions.test.ts`, `kept.test.tsx`, `store.test.ts`,
  `liveStore.test.ts`, `WorkspaceTabs.test.tsx`.

### REQ-UI-57 — Conversations that show the work
Each saved workflow shall have its own conversation with the AI assistant, and a new workflow another. A request
shall go on while the person works on something else, and two workflows may have one each at the same time. The
person shall be able to start a new conversation at any time, and to find the earlier ones and their drafts.
- While it works, the assistant shall show each thing it does as it happens (REQ-AUTHOR-06): what was sent, what
  the model thinks and writes, the step it is on, what the checks found, and every further attempt, with time,
  tokens, and cost. Afterwards these lines shall fold into one that opens again. The step being written shall be
  marked on its card.
- A request shall say by name what else it carries, such as the last run or unsaved edits, and let the person
  leave each one out.
- The person shall be able to stop a request, send it again, or take its text back to change it. A reload shall
  bring back conversations and waiting drafts, and say when a request ended because the page closed.
- The actions of a waiting draft shall stay in reach however long the conversation is. A request that fails shall
  show the reason the model's provider or the server gave.
- **Rationale:** a developer trusts what they can inspect. A spinner hides whether the model is slow, stuck, or on
  its second attempt.
- **Delivered by:** M2.18. The last 30 conversations stay in the browser. **Verified by:**
  `AssistantPanel.test.tsx`, `assistantStore.test.ts`, `partialAnswer.test.ts`.

### REQ-UI-58 — Edit inside a change
Where a change is not final (an unsaved edit of an AI step, a draft of the assistant, a proposed write), the
person shall be able to correct the new text in the diff, one change at a time or the whole file, and to undo one
change and keep the others. If a text cannot be used, then the UI shall say why and keep it in the field. A
change that is already saved or recorded shall offer nothing to edit.
- **Rationale:** a person who sees a wrong line should fix it there, not look for its field somewhere else.
- **Delivered by:** M2.18. **Verified by:** `DiffView.test.tsx`, `lineDiff.test.ts`, `ReviewPanel.test.tsx`,
  `AssistantPanel.test.tsx`, `WorkerEditor.test.tsx`.

### REQ-UI-59 — Act on each finding
When a step returns findings, the UI shall show each one with its kind, place, and message, and with the lines of
code it points at when only one place can be meant. Each finding shall offer what a person can do about it:
- ask for a fix, while the run waits for a review that can still be sent back. It adds the finding to the change
  request, which the person reads and sends;
- dismiss it, which lowers the count shown for the step and can be undone. A dismissed finding shall offer to
  improve the step that reported it, as a request to the assistant that the person reads and sends;
- copy it with its place and code.
- **Rationale:** a list of findings without actions leaves the person to carry each one by hand to the step, the
  review, or another tool.
- **Delivered by:** M2.18. Dismissed findings stay in this browser. **Verified by:** `Findings.test.tsx`,
  `core/findings.test.ts`.

### REQ-UI-60 — Back, Forward, and reload
The browser's Back and Forward shall go through the places the person opened (views, workflows, run pages, Docs
pages, datasets, and evaluations), one press for each, and a reload shall stay on the same place. A section of the
page on screen is not a place of its own. A place whose run is gone from the server shall open without it.
- **Rationale:** people press these buttons without thinking. When they leave the app, the work seems lost.
- **Delivered by:** M2.18. **Verified by:** `browserHistory.test.ts`, `DocsView.test.tsx`, `EvalRuns.test.tsx`.

### REQ-UI-61 — Every window size, and a way out of an error
Every view, panel, and dialog shall work from a 320-pixel-wide phone to a wide monitor, in a low window, and while
the window changes size: each control in reach, no text cut without a sign, and no page that scrolls sideways.
- The canvas, the step panel or the review, and the assistant shall sit side by side, with Run activity under the
  canvas. Where the canvas would keep less than 600 pixels, the panel opened last stands alone beside it (REQ-UI-64).
  Where there is no room for the canvas and one panel, the panel shall take the place of the
  canvas until it is closed. Where an open Run activity leaves the canvas low, the canvas shall show the whole
  workflow smaller, without its tools.
- A change of size shall keep the step that is selected, or that waits, in view, what the person typed, and their place in a list or a
  conversation. The canvas shall frame the workflow again only while the person has not moved it.
- If the UI itself stops on an error, then it shall show what happened, with a way to copy it and to reload,
  instead of a blank page.
- **Rationale:** people keep the app beside an editor or a terminal, in whatever space is left. A control that
  leaves the window looks the same as one that does not exist.
- **Delivered by:** M2.18. **Verified by:** `Canvas.test.tsx`, `kept.test.tsx`, `ReviewPanel.test.tsx`,
  `Crash.test.tsx`, and a browser pass over 36 window sizes in both themes (see PHASE-2-PLAN.md M2.18).

### REQ-UI-62 — What a workflow uses, and where its result went
Before a run, the UI shall list what the open workflow uses from outside it: the model providers with their models
and fallback models, the keys its steps name, the sites, the commands, and the workspace folder. Each line shall
name the steps that use it and say whether it is ready. The list shall stand in **Prepare run** and in the
workflow's details, and the settings of a step shall show the keys of that step.
- If a step needs a key that is not set, then the UI shall name the key and the step above the canvas and in
  **Prepare run**, without preventing the run, and let the person add the key in the list. A key a step can go
  without shall not be called missing. The UI shall never show the value of a key.
- Where a step uses a run input, its card and its settings shall show the value: the one of the run on screen, or
  the one saved for the next run. The page of a run shall show its inputs. These values shall be plain text: only
  what comes out of a run is a link.
- When a web request answers with a page for people (`html_url`, `web_url`, or `links.html.href`), its output shall
  link to that page and name the site; for a request that only reads, to the address it read. A finished run shall
  link to the last page it published. Only `http` and `https` addresses shall become links.
- **Rationale:** a missing key showed only after the AI steps were paid for, and nothing said which address a run
  used or where to see what it published.
- **Delivered by:** M2.18. **Verified by:** `core/needs.test.ts`, `core/artifactPresentation.test.ts`,
  `WorkflowNeeds.test.tsx`, `ToolForm.test.tsx`, `NodeArtifactPreview.test.tsx`, `RunControls.test.tsx`.

### REQ-UI-63 — The artifact on the step
A step shall show what it made as the thing itself, not as the record around it: the text a request published,
the file a step read or wrote, the page or data a site answered with, the text a command printed. The card shall
show its name, its size and how it starts; the output viewer (REQ-UI-39) shall show it whole. Both shall read it
by what it is: Markdown rendered, a diff in its colors, JSON and code in theirs, an image, a PDF, a folder.
- A kind of file the browser does not draw shall be offered as a download with its type. Nothing that came from
  outside shall run or load by itself in the page.
- Each card shall have the same rows in the same order: name and action; what the action works on (address, path,
  command or message) or what an AI step is for; state, with cost and time; and what it made, or what went wrong
  and how to fix it. A row shall keep its height in every state, so that the cards beside each other line up.
- When a command ends with an error code, or a site refuses a request, and the run goes on, the card shall say so
  instead of "done".
- **Rationale:** the card showed the record ("HTTP 200", "bytesWritten 106") where a person looks for the result,
  and its rows moved with its content, so a workflow was hard to read at a glance.
- **Delivered by:** M2.18. **Verified by:** `core/artifact.test.ts`, `core/live.test.ts`, `core/steps.test.ts`,
  `ArtifactViewer.test.tsx`, `NodeArtifactPreview.test.tsx`, `Canvas.test.tsx`.

### REQ-UI-64 — Panels that take turns
The review, the settings of a step, the assistant and Run activity shall open, close and take each other's place in
one movement. The panel opened last shall be in front. The one behind it shall wait as it was, with what the person
typed and where they were in it, and come back when the front one closes.
- The canvas shall keep the place and zoom that the person gave it. When a panel would hide the step in focus, the
  canvas shall move only as far as it takes to show that step, and go back when the panel closes, also after a
  review, a saved draft, a visit to another workflow, or a reload. Only the person changes that place, by moving
  the canvas, arranging the steps, or adding one.
- Focus shall go to what was opened, and back to what it was opened from. A panel that comes back by itself shall
  take no focus.
- When the system asks for reduced motion, panels shall only fade.
- **Rationale:** panels appeared and vanished at once, a review took the place of the settings for good, and the
  canvas stayed where a panel had pushed it, so each detour cost the person their place.
- **Delivered by:** M2.18. **Verified by:** `panels.test.ts`, `App.live.test.tsx`, `Canvas.test.tsx`, and a browser
  pass over each pair of panels in both themes, on a phone, in a low window and with reduced motion (see
  PHASE-2-PLAN.md M2.18).

### REQ-UI-65 — From a failure to its fix
A step that failed shall offer what to do about it beside its error, on the card, in its settings, in its result and on
the page of the run: go on from it, or have AI correct it. **Fix with AI** shall write the request in the assistant,
about that step and with the reason of the failure, for the person to read and send. It shall not be offered when the
problem is not in the definition: a key, a site or a model that does not answer, something the workflow is not allowed
to reach, a budget, or a run that somebody stopped. A run that stopped at its limit shall say which one and by how
much, and offer a higher one for that run (REQ-BUDGET-06), with an amount the person can change. When the step changed
after the run, the UI shall say that only a new run uses the change, instead of offering to go on from it, beside the
step and wherever the run can be resumed.
- **Rationale:** Resume already kept the finished steps, but only a button away from the failure, at the bottom of
  the screen. A resumed run keeps the workflow it started with
  ([ADR 0030](../adr/0030-settings-reach-a-resumed-run.md)), so going on after a correction would repeat the failure.
- **Delivered by:** M2.22. **Verified by:** `Recovery.test.tsx`, `core/budget.test.ts`, `core/live.test.ts`,
  `core/runSteps.test.ts`, `Timeline.test.tsx`.

### REQ-UI-66 — An AI step at work
While an AI step runs, its card, its settings and the page of the run shall show what the model is doing: waiting,
thinking or writing, with its last words as they arrive, how much it wrote and for how long. The words shall stay at
the end unless the person scrolls up. A small card shall show the amount.
- **Delivered by:** M2.22. **Verified by:** `Recovery.test.tsx`, `liveClient.test.ts`, `liveStore.test.ts`.

### REQ-UI-67 — A changed file shows its changes
When a step wrote to a file that was there before, its card and its output shall start at what changed in the file,
also for the AI step whose answer has the text. Only a new file shall look new. The review records what the file had
before; without a review, the output shall show the text. When a person changed the text in the review, the change
shown is theirs. An AI step in a draft of the assistant shall show what changed since the draft before, or since the
saved version.
- **Rationale:** a corrected file was shown as if all of it was new, so the person had to read all of it.
- **Delivered by:** M2.22. **Verified by:** `core/approvals.test.ts`, `ArtifactViewer.test.tsx`,
  `NodeArtifactPreview.test.tsx`, `AssistantPanel.test.tsx`.

### REQ-UI-68 — Ways to read an output
The output of a step shall name the ways to read it side by side: **Changes**, when there are any, **Formatted** and
**JSON**. Copy and Download shall take what is on screen. The card of a step shall offer the download too.
- **Delivered by:** M2.22. **Verified by:** `ArtifactViewer.test.tsx`, `NodeArtifactPreview.test.tsx`.

### REQ-UI-69 — Steps that ask first
A step that writes a file, runs a command, changes the repository or sends something out shall say that it asks the
person first (REQ-TOOL-05): on the canvas, in its settings, and by name in the dialog before a run, when one opens. A
step with an approval that stands (REQ-RUNTIME-11) shall not say so.
- **Rationale:** the runtime already stopped before every change, and nothing said so until it did.
- **Delivered by:** M2.22. **Verified by:** `core/steps.test.ts`, `ToolForm.test.tsx`, and the browser pass of M2.22.

### REQ-UI-70 — A draft on the canvas
While a draft of the assistant waits and the assistant is open, the canvas shall show the workflow as the draft makes it,
with the steps and connections that are new, changed or removed marked in words and not by color alone. It shall say that
nothing is saved, and let the person see the saved version and come back. The draft on the canvas shall be only to look
at; choosing a step in it shall make the next request about that step. A run at work shall keep the canvas. When steps
were added, no step shall cover another.
- **Rationale:** a list says what changed, but not where it is in the process or what comes before and after it.
- **Delivered by:** M2.23. On a phone the assistant covers the canvas, so there **See changes** shows the draft.
  **Verified by:** `core/draftGraph.test.ts`, `core/layout.test.ts`, `Canvas.test.tsx`, and the browser pass of M2.23.

### REQ-UI-40 — Data-first home
The Orchestrator home shall lead with run totals for the last seven days, each compared with the seven days
before, and an "Active now" list of running runs, runs awaiting approval, and watched branches, each with a
direct action. Saved workflows shall follow below them.
- **Replaced by:** REQ-UI-44 (owner decision, 2026-12-23). The home leads with the last 30 finished runs instead
  of seven-day totals.

### REQ-UI-44 — Run charts
The Orchestrator shall chart the most recent finished runs. It shall open with the share that succeeded and
the result of each run in order. One flow shall follow them from workflow to
result or, for failed runs, to the reason, measured in runs, spend, or working time. Beside it, the UI shall
show the spend and time of each run, the cost of a successful run, the spend by step, the time split between
AI steps, tools, and waiting for review, and the share of money and time spent on failed runs. Each workflow
shall have one line with the outcome of each run, how many succeeded, the typical working time, and the spend.
A chart shall lead with what it shows, such as the reason behind most failures, and name a reason or a
workflow only when it stands out. Selecting a workflow shall
narrow the numbers. Each run in a chart shall open that run, no chart shall convey a result by color alone,
and the failure reasons shall remain readable as a list.
- **Rationale:** totals alone do not say whether runs work or what to fix. Counting runs instead of days
  keeps the charts useful in a workspace that has been idle.
- **Verified by:** `OrchestratorMetrics.test.tsx`, `chartData.test.ts`, `core/server/runstats_test.go`.

### REQ-UI-45 — A dock and one floating header
The UI shall keep navigation and workspace-wide controls in one dock that floats at the left of every view, or the bottom of a phone,
marks the view in use, and names each icon on hover or focus. In the Editor the header shall float over the
canvas in one row: open workflows and runs, then the actions of the one in view. Exactly one tab shall be
active. Nothing that floats shall cover the end of a page or another control.
A run opened from another view, or a run of another workflow, shall fill the Editor on a page with its own tab;
a run started from a workflow, or opened from its History, shall stay under its canvas. A notice shall lead to
the workflow that has the run. Run activity shall appear only in the Editor.
- **Rationale:** stacked bars took the space of the work, and a run shown under another workflow's canvas
  read as a run of that workflow.
- **Verified by:** `Dock.test.tsx`, `Toolbar.test.tsx`, `RunControls.test.tsx`, `App.test.tsx`.

### REQ-UI-46 — One evaluation card
The UI shall show every evaluation, saved, running, or a single candidate's result, on the same card: its
verdict in words, then the evidence. Each candidate shall appear on one 0–100% scale with its agreement, the
95% interval around it, and the share needed to propose a switch. The scale shall be solid up to the low end
of the interval, so a model has enough evidence when the solid part reaches the share needed. An evaluation
with too few cases shall say so in place of a result.
- **Rationale:** "2 of 2" reads as proof. The interval and the threshold show that it is not.
- **Verified by:** `Card.test.tsx`, `EvalRuns.test.tsx`, `server.TestEvalJobFromTheWorkspace`.

### REQ-UI-47 — A run on its own page
A run that fills the Editor shall open with its outcome in words, when it ran, how long it took and how long
it waited for a review, its steps done, spend, and tokens. The timeline shall place every step on the time of
the run, with one bar for each time the step ran, and AI steps, tools, and waiting for review told apart by a
key. Selecting a step shall show
its output or its error beside the steps, or below them where there is no room, and a failed run shall open
on the step that failed.
- **Rationale:** a list of step names and states does not show what ran together, what waited for a person,
  or where the time went.
- **Verified by:** `Timeline.test.tsx`, `runSteps.test.ts`, `App.live.test.tsx`.

### REQ-UI-48 — An evaluation report that shows the disagreements
An evaluation report shall open with its verdict, then each model's agreement with its interval and
threshold, then every case against every model, the cases that differ first. The report shall not convey a
match by color alone. Selecting a case shall say in one sentence what each model decided, then show the
answers side by side. Findings on the same line shall appear together, and the ones that more than one model
flags, within three lines, shall come first and say so.
On the same screen a person shall record their own verdict on a review: approve, comment, or request changes,
and one sentence of why. The screen shall show which models gave each verdict and how many disagreements are
reviewed, work from the keyboard, and open the next disagreement after saving. It shall not ask for a review
verdict when the models answered something else.
The page of a running evaluation shall become its report when it ends, also for a person who comes back later.
- **Rationale:** the share of matching answers does not say which cases to read, and reading many of them is
  only realistic when each one is quick to compare and to decide.
- **Verified by:** `CaseMap.test.tsx`, `Cases.test.tsx`, `core/findings.test.ts`, `EvalRuns.test.tsx`.

### REQ-UI-49 — Keyboard, Esc, and movement
Every control shall work with a mouse or a keyboard. Esc shall leave a field, then close or go back one level
at a time, returning focus to what opened the level; it shall not discard typed text. Arrow keys, Home, and
End shall move inside tabs, lists, and charts, and Alt/Option with 1 to 5 shall open a view. Help shall list
the shortcuts. An action such as run, save, copy, or delete shall carry an icon beside its name. Before an
action that loses work and cannot be undone, such as deleting a workflow, removing a watch, or closing a
workflow with unsaved edits, the UI shall ask in a dialog that names the action and opens on **Cancel**.
Changing screens shall animate in the direction of the move without delaying input; with reduced motion
requested, screens shall only fade.
- **Rationale:** a person who opens many runs and reports in a row should not have to aim for each one, or
  lose their place on the way back.
- **Verified by:** `keyboard.test.tsx`, `App.test.tsx`, `Timeline.test.tsx`, `Orchestrator.test.tsx`,
  `BranchWatches.test.tsx`, `WorkspaceTabs.test.tsx`.

### REQ-UI-41 — Evaluations view follows report production
The UI shall keep the Evaluations view out of the navigation until the product can produce an evaluation
report (REQ-ROUTE-14). The report viewer of REQ-UI-25 is kept and returns with it.
- **Rationale:** a view that only opens a file the product cannot make yet reads as a dead end.
- **Satisfied by:** `wee eval` and the evaluations started in the app (M2.16), so the view stays visible.

### REQ-UI-42 — Tool step forms and permissions
The step settings shall edit a tool step through a form instead of raw JSON, keeping raw JSON as an option,
and shall let a field take a workflow input or an
earlier step's output. They shall show where the step runs, what the workflow allows it to use (commands
for the terminal, hosts for HTTP), and its timeout, and shall warn before a run when the step names a
command or host the workflow does not allow. They shall list what the step does without asking (REQ-RUNTIME-11)
and offer to ask again.
- **Rationale:** a tool step that fails only at run time, against an allowlist the editor never shows,
  cannot be built with confidence.
- **Delivered by:** M2.18. A missing permission is explained with the text to add to `wee.yaml`; the UI does
  not change permissions. **Verified by:** `ToolForm.test.tsx`, `core/steps.test.ts`.

### REQ-UI-43 — Test a step on its own
The step settings shall offer Test step, which starts a step test (REQ-CTRL-10) after showing the values it
will use: workflow inputs, the source of the upstream outputs, and, for an AI step, the model and the step's
cost limit. When the test finishes, the UI shall show its output in the step output viewer (REQ-UI-39) and
link to its record.
- **Planned for:** the backlog (UX1.3), after ADR 0022 is accepted. The assistant offers the same test for the steps of
  a draft it saved (REQ-AUTHOR-17, M2.23).

### REQ-UI-71 — Try it in the browser
A link in the README shall open a temporary environment in the person's own account, with WEE built, running and offering an
example that needs no repository, no GitHub access and publishes nothing. Without a model the person can watch the recorded
run (REQ-UI-27). The environment shall leave its address private (REQ-CTRL-13), and shall not give the steps the repository
token it receives. WEE shall host nothing.
- **Rationale:** installing a tool to find out whether it is useful is the largest cost of trying it.
- **Planned for:** M2.25. **Acceptance:** a person who never saw WEE goes from the link to a finished run without help and
  without a key.

### REQ-UI-72 — Choose the models of a run
**Prepare run** shall show, in one place, each model that the run calls: the one of the AI steps, and the ones of a search
of documents when a step reads them from inputs (REQ-TOOL-12, REQ-TOOL-13). Each line shall say what the model is for and
which steps call it. A model that a step names shall be shown with that step.
- The list to choose from shall have what the servers and the providers list now, with the kind that fits the use first and
  the others after it. It shall hide none, find by any part of the name, accept a typed `provider:model`, and ask in place
  for a key that a provider needs.
- When no step names a model, **Run** shall wait until the person chooses. The next workflow shall start from the last
  model chosen, on screen and only if it can be called. When some steps name one, the person shall choose whether those
  stay (REQ-MODEL-07).
- If a local model that the run would call is not listed by a running server, then **Run** shall wait, and the dialog shall
  name the model.
- The form of a search step shall offer, for each of the two uses, no model, **Chosen in Run**, or a model. **Chosen in
  Run** shall declare the input of the workflow, and leaving it shall remove the input that nothing else reads.
- **Rationale:** [ADR 0035](../adr/0035-search-by-meaning-with-small-local-models.md) and
  [ADR 0036](../adr/0036-an-ai-step-may-leave-its-model-to-the-run.md). A model chosen on another screen is not seen by
  the person who starts the run.
- **Delivered by:** M2.27. **Verified by:** `RunInputsModal.test.tsx`, `ModelPicker.test.tsx`, `ToolForm.test.tsx`,
  `core/searchModels.test.ts`, `core/needs.test.ts`.

### REQ-UI-73 — See how a search went
The result of a search step, on the canvas and on the page of a run, shall say which models it called, with their requests,
texts and time, or that it compared only words. It shall list the passages it gave, the best first, each with its place,
what brought it and its score (REQ-TOOL-18). The page of a run shall show, with its inputs, the models that it used.
- **Rationale:** a person who doubts an answer looks first at what the AI step was given, and why.
- **Delivered by:** M2.27. **Verified by:** `SearchDetails.test.tsx`, `Timeline.test.tsx`.
