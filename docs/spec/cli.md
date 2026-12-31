# Spec — CLI

**Prefix:** `REQ-CLI` · **Status:** STABLE (delivery M1.9; backup/restore M2.6; connections and model
override M2.20) ·
**Principles:** PRIN-02, PRIN-05, PRIN-06 · **Implementation:** `cli/` (M1.9)

One static Go binary, `wee`, that feels like Git or Terraform: instant startup, everything works from the
terminal, no UI required. The CLI is a pure client of the engine and its event stream.

### REQ-CLI-01 — Command surface
The binary shall provide `run`, `replay`, `inspect`, `validate`, `export`, `cache`, `init`, `list`,
(M1.12) `serve`, (M2.6) `backup`, and the polished zero-config `cli` entrypoint — each wrapping its core
package, with filled-in help text.
- **Delivered by:** M1.9 (+`serve` in M1.12 — `cli/cmd/serve.go`, wrapping `core/server`; see
  [spec/ui.md](ui.md) REQ-UI-02 and [ADR 0010](../adr/0010-websocket-transport.md)). Note: `export` takes a
  workflow *file*, not a bare `<name>@<version>` — M1.8's registry is in-memory, so there is no persistent
  registry to resolve a bare ref against; the CLI loads the file (+ its Workers) and exports its own
  id@version. **Verified by:** `cmd.TestReplayAuditReadsRecordedRun`, `cmd.TestInspectNodeShowsArtifact`,
  `cmd.TestExportRoundTrips`, `cmd.TestListShowsWorkflowAndExecution`, `cmd.TestCacheClear`,
  `cmd.TestValidateAcceptsGoodWorkflow`, `cmd.TestServeCommandRegistered`,
  `cmd.TestRunStarterExecutesInBackground`, `cmd.TestBackupCreateRestoreRoundTrip`,
  `cmd.TestBackupRestoreRefusesNonEmptyWithoutForce`, `cmd.TestCLICommandRunsZeroConfigExperience`.

### REQ-CLI-02 — First run without configuration
`wee init`, then `wee run examples/hello.yaml --model provider:model`, shall work with no other configuration: a model on
the person's computer needs no key, and a hosted one needs only the key of its provider in the environment. The example
shall name no model. Without `--model`, the run shall not start and shall list the models that can be called now
(REQ-MODEL-09).
- **Delivered by:** M1.9; without a named model in M2.27. **Verified by:** `cmd.TestInitScaffoldsRunnableExample`,
  `cmd.TestRunAsksForTheModelThatNoStepNames`. The model call itself needs a model, so a run to the end is a manual check.

### REQ-CLI-03 — Dual output: human and machine
`wee run` shall render live per-node status (spinner→check, running cost, cache badges) for humans, and
with `--json` emit line-delimited JSON that matches the event schema exactly — the same stream the UI
consumes; never two sources of truth.
- **Rationale:** PRIN-02; the event stream is the one boundary.
- **Delivered by:** M1.9. Both views consume the same event stream, read from the log via
  `eventlog.ReadAll` (not a second in-memory copy). The human view styles status lines with lipgloss (green
  ✓ / red ✗, a distinct CACHE HIT badge, a running cost) — no full-screen TUI. **Verified by:**
  `cmd.TestRunToolWorkflowSucceeds` (--json lines decode to `domain.Event`, bracketed by ExecutionStarted/
  Finished), `render.TestJSONRendererEmitsValidEventLines`, `render.TestHumanRendererShowsBadgeAndRunningCost`.

### REQ-CLI-04 — Precise exit codes
The binary shall exit `0` on success, `1` on node failure, `2` on budget exceeded, `3` on validation
error, `130` on SIGINT.
- **Delivered by:** M1.9. **Verified by:** `cmd.TestRunToolWorkflowSucceeds` (0),
  `cmd.TestRunUnregisteredWorkerExits1` (1), `cmd.TestRunInvalidWorkflowExits3` (3),
  `cmd.TestRunCancelledExits130` (130, via cancelling the same context SIGINT cancels), and
  `cmd.TestExitForRunMapping` for the budget-exceeded (2) mapping — a real budget trigger needs a priced
  model call, so it is verified at the mapping layer.

### NFR-CLI-01 — Instant startup
`wee --help` shall complete in under 50ms (measured).
- **Delivered by:** M1.9. **Verified by:** `cmd.TestStartupUnder50ms` (builds the real binary, asserts
  best-of-7 under 50ms; measured ~10ms).

### REQ-CLI-05 — Workspace backup and restore
The binary shall back up and restore the workspace state directory, including execution records, artifacts,
cache, and non-secret settings. Restore shall reject path-traversal entries and shall refuse to write into a
non-empty workspace unless the operator explicitly passes `--force`.
- **Delivered by:** M2.6. **Verified by:** `cmd.TestBackupCreateRestoreRoundTrip`,
  `cmd.TestBackupRestoreRefusesNonEmptyWithoutForce`, `cmd.TestBackupRestoreRejectsUnsafeEntry`.

### REQ-CLI-06 — `wee run` uses the workspace's model connections
`wee run` shall resolve model providers from the workspace settings the same way `wee serve` does
(provider base URLs and model connections, each with its own key), and shall accept `--model
provider:model` to override the model of every Worker node of the run (REQ-MODEL-07).
- **Rationale:** a local model configured once works from the terminal and the UI alike.
A `--resume` without `--model` shall be refused when the Workers now declare different models than the
execution pinned, so a resume never switches models silently.
- **Delivered by:** M2.20. **Verified by:** `cmd.TestRunUsesTheWorkspaceModelConnections`,
  `cmd.TestRunModelFlagOverridesEveryWorker`, `cmd.TestParseModelFlag`, and the M2.20 proof.


### REQ-CLI-07 — Discover local models from the terminal
When a person invokes `wee models`, the CLI shall list available local models with identifiers accepted by `wee run --model`.
- **Delivered by:** M2.21.
- **Verified by:** `wee models` and `wee run --model` against MLX.
