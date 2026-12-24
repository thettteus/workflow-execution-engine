# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). This project will follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) from its first tagged release.

## [Unreleased]

### Added

- Draft or revise a workflow from a description with a model you choose, hosted or local, from the SDK
  (`sdk.Author`, `sdk.Accept`), the CLI (`wee draft`) and the web app (**AI assistant**). WEE checks the
  draft like any workflow, plus unknown tools, unresolved `${step.field}` references, terminal commands
  with spaces, budgets too small for their AI steps and steps that pretend to be approvals. It lists
  the changes with budget, tool, approval and model changes first, and shows the instructions, rules and
  success criteria an edit adds or removes. The assistant stays beside every view, names
  the step or workflow each request changes, warns when a draft goes beyond the step, keeps refining an unsaved draft, and can be stopped while it writes. Drafting never
  runs the workflow, calls its tools, grants permissions or approves anything; saving uses the library's
  stale-version check and records the authoring model, tokens and cost beside the version
  ([ADR 0024](docs/adr/0024-ai-authoring-boundary.md)).
- Run charts in the Orchestrator: the last 30 finished runs followed from workflow to result and failure
  reason, by number of runs, AI spend or working time; AI spend per run and by step; time split between AI
  steps, tools and waiting for approval; and the runs of each workflow. Select a workflow to narrow them. They replace the seven-day totals. `GET /api/executions` reports the time
  split, the spend by step, and the failed step and reason of each run.

- Issue Triage starter (`examples/issue-triage`): reads a public GitHub issue and returns one type, from the
  opening title and body only. Its baseline against maintainers' labels is in
  [experiment](examples/issue-triage/experiment/README.md).
- Watches can start a run for each new issue (`--event issue`) or failed CI run
  (`--event workflow_failure`), once per issue or attempt, with the same bot filter and spend cap. The app
  creates every kind of watch, pull requests included, under **GitHub watches**.
- `http` steps can keep only named fields of a JSON response with `responseFields`, so the rest is never
  recorded or sent to a model.
- Add a step by what it does: one searchable list of actions such as "Read a file", "Run a command" or
  "Commit", at the end of the workflow or inside a connection.
- Tool steps have forms with a field for each value, which can come from a workflow input or an earlier
  step. Terminal and web steps say when the workflow is not allowed to use a command or host, with the text
  to add to `wee.yaml`. `GET /api/workflows/{id}` reports those permissions as `access`.
- **Run from the terminal** shows the `wee run` command for a run, before it starts or after, with the same
  inputs, cost limit, cache mode and model (`POST /api/run/command`, `GET /api/executions/{id}/command`).
- Duplicate or delete a saved workflow from the Orchestrator. Recorded runs stay, and WEE says when a GitHub
  watch uses the workflow.
- Fill an AI step's instructions, rules or criteria from a Markdown file.
- A step's output opens with the step's name, type, time and AI cost, ready to copy or download.

### Changed

- The template gallery keeps the workflows whose results can be compared and labeled: PR Review, Change Risk,
  Issue Triage and PR Review Autofix. Test Generator and Dependency Audit stay in `examples/`.
- The canvas draws connections in right angles around the steps, writes each condition on its line ("if
  approved"), and after a run shows the path it followed and the steps it did not run. Pointing at a step brings
  its connections forward. Steps have readable names, and every workflow reads from left to right.
- Zoom, arrange and add step share one bar. A workflow opens whole when it stays readable, and is framed again
  when Run activity opens.
- Steps stand out from the canvas. An AI step takes the opposite tone of the theme, dark on light and light on
  dark, and a tool step has an icon colored by what it does. Each card says what the step does,
  or what it still needs.
- Step settings open on what the step does. Model, what it reads, rules, answer, success criteria and retries
  are one line each, with the current value, and open in place. A run's output moved to a **Result** tab, the
  name is edited in the title, and each rule has its own box. An AI step's answer is a list of named fields
  instead of JSON Schema, which remains available under **Advanced**.
- The Editor says when an AI step has unsaved changes, because a run uses its last saved version.
- Renaming a step updates the references to it in other steps.
- The command palette uses the same icons and step list as the canvas, and shows the shortcut of an action
  that has one.
- Evaluations use one card for saved, running and per-model results. It states the verdict and places each
  model on a 0–100% scale with its 95% interval and the share needed to switch. `GET /api/evals` reports
  that interval, the threshold, and the time and cost per case. The scale is solid as far as the evidence
  goes, so a model is ready to try when the solid part reaches the share needed. A report also says how much
  less or more each model costs per case than the reference.
- A run's page opens with its outcome and places every step on the run's time, with waiting for approval
  apart from work. A failed run opens on the step that failed.
- An evaluation report opens with its verdict and shows every case against every model, so the answers
  that differ are one click away.
- The web app works without a mouse. Esc closes or goes back one level at a time, arrows move inside tabs,
  lists and charts, Alt/Option + 1 to 5 opens a view, and `?` lists the shortcuts. Screens, panels and
  charts move between states, and only fade when the system asks for reduced motion.
- Navigation moved to a dock that floats at the left of every view, and the Editor's header floats over
  the canvas in one row instead of three. Templates, import and export are in its ⋮ menu; clearing a run's cache and downloading its
  bundle are in the run's ⋮ menu. A run opened from its tab or the Orchestrator fills the Editor, and a
  run never appears under another workflow's canvas.
- A run's **Metrics** tab leads with cost, time, tokens and reused results, then shows cost by step, the
  slowest steps, and retries, format errors and failures, above the table of every step.
- The Orchestrator opens with the share of runs that succeeded and the result of each one. Each chart leads
  with what it shows: the reason behind most failures, the cost of a successful run, the step that costs most.
  Its charts, a run's metrics and the evaluations share the same cards, marks and colors.
- Comparing two answers in an evaluation starts with what each model decided. Findings on the same line are
  together, and the ones more than one model flags come first. Recording your own verdict takes a letter, one
  sentence and Ctrl/⌘ + Enter, which opens the next disagreement.
- Docs shows one page at a time, with a search over every section, an index of the commands and calls in each
  reference, and code that is highlighted and ready to copy.
- **Prepare run** is one column that starts at its first input, ready to paste into. It names the pull request a
  link points to, and says next to **Run** what is still missing.
- Notifications show what happened by icon and open the run they are about. The pop-up leaves on Esc, on a
  click elsewhere, or after a few seconds; one that waits for your review stays. The list closes the same ways.
- Settings, GitHub watches, templates, Datasets, Help and the new evaluation use the same controls: switches,
  grouped rows, option cards and tabs. Settings shows each connection on one line that opens to its fields, and
  the Orchestrator opens it on the section you pick.
- Deleting a workflow, removing a watch and closing a workflow with unsaved edits ask in a dialog that opens
  on **Cancel**, instead of the browser's own.
- History lists the newest run first, with when it started.
- The dark theme is lighter, with softer text and clearer borders.

### Fixed

- Saving a workflow to the library no longer fails when `wee serve` runs with a relative `--workspace`,
  which is the default.
- Evaluation reports saved before the reference model was recorded open instead of failing.
- Evaluation reports saved before each model's choice was recorded show it, and count it against your verdicts.
- An evaluation of something other than a review no longer asks for an approve or request changes verdict.
- Opening an old run no longer sends a "Run finished" notification. A run that still waits for a review does.
- Opening a saved workflow from the Orchestrator shows its steps instead of leaving them off screen.
- Step settings show the text of a new AI step version saved elsewhere, instead of the previous text
  under the new version number. Unsaved edits are kept.
- A removed notification no longer comes back when its run reports something new. Turning on browser alerts from
  the list also saves the setting, and a changed notification setting applies without a reload.
- Closing Settings saves a key that was typed but not saved, instead of dropping it.
- Datasets show dates in local time instead of UTC.

## [0.1.0] - 2026-12-20

The first tagged release. It publishes the Go module so a program can depend on it with
`go get github.com/thettteus/workflow-execution-engine@v0.1.0`. No `wee` binaries are published: build
the CLI and the web app from a checkout as the [README](README.md) shows. What the release contains is
listed in the README's [Available today](README.md#available-today). The milestone history in
[docs/ROADMAP.md](docs/ROADMAP.md) and the execution plans ([Phase 1](docs/EXECUTION.md),
[Phase 2](docs/PHASE-2-PLAN.md)) records how each part was delivered and verified.

### Compatibility

- Requires Go 1.23 or newer.
- Before 1.0, a minor version may change the public Go API: `sdk` and the `core/...` packages. Each change
  is listed here. A patch version does not change it.
- Workflow and Worker files (YAML or JSON) keep their keys. Files that load today keep loading.
- A Worker built in Go now has the same identity as the same Worker read from a file, so its content hash
  differs from earlier builds. The first run after upgrading misses the cache for that Worker once.
  Recorded runs, Worker files, and datasets keep their hashes.

### Added

- `CONTRIBUTING.md`, `SECURITY.md`, and this changelog.
- The SDK guide starts from an empty module: install, a first run with a typed result, the same workflow
  through `wee run` and the Editor, a refused run with its fix, and troubleshooting.
- `go run . -export <dir>` in `examples/sdk-external` writes the example as Workflow and Worker files.
- A test runs one workflow through the SDK and through the `wee run` loader and compares the graph,
  each Worker's definition hash, and every node's result. CI also runs the example module's tests.

### Security

- `wee serve` answered every origin with `Access-Control-Allow-Origin: *` and has no authentication. Any
  web page could rewrite a provider's base URL through `PUT /api/settings`, then start a run and receive the
  provider API key; it could also approve mutations, start unattended runs, and set arbitrary environment
  variables. Changes:
  - The API now serves only its own origin and loopback origins, echoing the origin instead of `*`.
  - The WebSocket accepts the same origins.
  - A loopback listener refuses non-loopback `Host` headers (DNS rebinding).
  - `/api/secrets` accepts only credential-shaped names.
  - `compose.yaml` publishes the port on `127.0.0.1` only.

  See `docs/threat-model.md` §6. Authentication is still M2.7.

### Fixed

- The event-log hash chain forked in every execution with two or more approval decisions. `wee serve`
  recorded decisions through one log instance while the resumed run appended through another, and each
  cached its own chain head. Appends are now serialized per file across instances, and a cached head is
  trusted only while the file size matches. Logs recorded before this fix still fail verification and are
  left unmodified.
- `wee replay <id>` now verifies the hash chain and fails with `integrity: FAILED` on a break. Before, the
  chain was written but never checked outside tests.
- Spend on model calls whose output the contract rejected was dropped: only the final successful attempt
  was counted, and a node that failed counted nothing. Rejected attempts now count toward the node, the
  budget, the server's run summary, the audit, the CLI's running total, and the UI. `Failure` events carry
  `costUsd`/`tokens`, and `Retry` events carry per-attempt spend.
- A resumed run started a fresh budget, so every approval pause reset the cost and token limits. A resume now
  continues the execution's recorded spend and halts before dispatch if it already exceeds a limit. Duration
  still restarts per segment.
- The node cache key did not cover a Worker's objective or constraints. Editing a `*.worker.yaml` in place
  without a version bump served the old output from cache. The key now includes the definition's hash, which
  invalidates existing cache entries once.
- Separate cache instances on one workspace (one per run, plus the server's) could drop each other's entries,
  and a run in flight could resurrect entries a "clear cache" had removed. The index is now re-read under a
  per-directory lock on every operation.
- `pr-review-autofix@1.2.1`: `push-plan@1.0.1` and `locate-file@1.0.2` add `pattern` constraints, so a
  malformed SHA, branch, or non-GitHub URL fails the contract before reaching a tool. The template bundle was
  regenerated.
- The flagship case study and README attributed run `3b8c09`'s rejection to a dropped copyright header. The
  recorded artifacts do not support that: the model fetched the head commit's file, and the verifier
  rejected an unchanged file for a wrong reason. Both documents are corrected.
- `docs/VISION.md` no longer implies built-in webhook or cron triggers. CI, cron, and hooks invoke `wee run`.
- The lint job had never succeeded on any commit: `golangci-lint` was pinned to v1.55.2, built with go1.22,
  whose typechecker cannot parse the go1.23 this module targets. Bumped to v1.64.8, the last v1 release.
- Two unchecked `json.Decoder.Decode` errors in the server tests, which would have reported a malformed
  body as a confusing assertion failure against the zero value.
- A deprecated `tar.TypeRegA` case in `wee backup restore`. `archive/tar` normalizes that flag before
  returning a header, so the branch was unreachable.
- Flaky `SettingsModal` secret save/clear tests, which chained three wall-clock waits and could exceed
  their budget under a loaded full-suite run.
- Two docs used `prompt` as a domain concept where the canonical term is `Context` or `inputs`.
