# Spec — SDK (Go)

**Prefix:** `REQ-SDK` · **Status:** STABLE (delivery M1.10) · **Principles:** PRIN-03, PRIN-04 ·
**Implementation:** `sdk/` (M1.10)

Developers build workflows in code. The SDK is Go — the same module as the engine, embedding it directly
(no subprocess, no serialization boundary at authoring time). A TypeScript authoring SDK remains an unscheduled option.

### REQ-SDK-01 — Fluent builder to the same canonical form
The SDK shall provide `sdk.New(...)`, `.Worker(...)`, `.Parallel(...)`, `.Merge(...)`, and `Run(ctx, ...)`,
compiling to exactly the canonical definition format — a workflow defined in YAML and the same workflow
defined via the SDK shall produce **byte-identical content hashes** (REQ-DEF-02).
- **Rationale:** no privileged path; the SDK is a third door into the same room.
- **Delivered by:** M1.10 (`sdk.Builder`, frontier-based `Worker`/`Tool`/`Parallel`/`Merge`; `Run` assembles
  the engine over the in-code Workers). **Verified by:** `sdk.TestSDKAndYAMLHashIdentical` (SDK graph and
  hand-written YAML content-hash identically), `sdk.TestParallelMergeGraphShape`,
  `sdk.TestRunStreamsEventsAndCompletes` (Run + `Events()` + `Wait()`).

### REQ-SDK-02 — Typed artifact access
The SDK shall expose execution results with typed access via generics —
`sdk.Artifact[T any](exec, nodeID) (T, error)` — validated against the node's contract schema.
- **Delivered by:** M1.10. Note: the artifact is validated against the Contract *at execution time*, before
  it is stored (REQ-WORKER-03) — so a worker node's output is already schema-guaranteed; `Artifact[T]`
  decodes that stored, already-valid artifact into the caller's Go type rather than re-running validation.
  **Verified by:** `sdk.TestArtifactTypedAccess`, `sdk.TestArtifactUnknownNodeErrors`.

### REQ-SDK-03 — Flagship in ≤100 lines
The flagship demo (PR review & auto-fix) expressed via the SDK shall fit in at most 100 lines.
- **Rationale:** PRIN-06 — the API earns its keep by being small.
- **Delivered by:** M1.10 (`examples/sdk-pr-review/main.go`, 87 lines). **Verified by:**
  `examples.TestSDKFlagshipUnder100Lines`.


### REQ-SDK-05 — Local model selection
When a caller selects a model for a programmatic run, the SDK shall use and record that model for all AI steps.
- **Delivered by:** M2.21.
- **Verified by:** `sdk_test.TestRunUsesModelChoice`.

### REQ-SDK-06 — Build validates like `wee run`
When `Build()` is called, the SDK shall run the same workflow schema and graph validation `wee run` runs
before a file executes (unknown or orphaned nodes, cycles, undeclared `${input:...}` references, revise
targets) and shall reject any Worker whose Contract `outputSchema` does not compile, so these mistakes fail
before a model call is paid for. The builder shall declare workflow inputs with `.Input(domain.InputDecl)`,
the same entries as the YAML `inputs` list.
- **Rationale:** PRIN-03 — the SDK is not a privileged path, so it does not get to skip the checks a YAML
  author gets; a graph typo must never produce a run marked succeeded.
- **Delivered by:** DX-02. **Verified by:** `sdk.TestBuildRejectsWhatWeeValidateRejects`,
  `sdk.TestBuildRejectsAnInvalidOutputSchema`, `sdk.TestInputDeclaresAWorkflowInput`,
  `sdk.TestSDKAndYAMLHashIdentical` (now with a declared input).

### REQ-SDK-07 — An explicit Budget
If a workflow is built without calling `.Budget(...)`, then `Build()` shall return an error instead of
running with a zero Budget. `.Budget(domain.Budget{})` remains the explicit way to run without limits.
- **Rationale:** the workflow schema requires `budget`, and a zero Budget means no cost, token or duration
  limit and no transient retries; a forgotten line must not silently turn off both.
- **Delivered by:** DX-02. **Verified by:** `sdk.TestBuildRequiresABudget`.

### REQ-SDK-08 — Tools are checked before a run starts
If a tool step names a tool that is not registered in `RunOptions.Tools`, then `Run` shall return an error
naming the node and the tool before any node executes.
- **Rationale:** PRIN-05 — a certain failure must not be discovered after upstream AI steps were paid for;
  tool wiring stays explicit and deny-first (PRIN-10).
- **Delivered by:** DX-02. **Verified by:** `sdk.TestRunRejectsAnUnregisteredTool`.

### REQ-SDK-09 — Approve or reject a paused run from Go
When a programmatic run pauses before a mutating tool call (REQ-RUNTIME-07), the SDK shall list its pending
approval checkpoints and shall let the caller approve or reject one, resuming the same execution without
re-running finished steps. The decision is recorded in the event log exactly as a decision made through
the control plane is, through the same engine function.
- **Rationale:** a paused SDK run must not be a dead end; one decision path keeps the record identical
  whichever door the decision came through.
- **Delivered by:** DX-02 (`Execution.PendingApprovals`, `Approve`, `Reject`; `engine.Approvals` and
  `engine.DecideApproval`, now shared with `core/server`). **Verified by:**
  `sdk.TestApproveResumesAPausedRun`, `sdk.TestRejectEndsAPausedRun`,
  `sdk.TestArtifactOnAPausedRunNamesThePause`, and the existing `core/server` approval tests.

## External developer experience — DRAFT

### REQ-SDK-10 — Published module
When following the quickstart in a clean external Go module, a developer shall be able to install a documented published version with `go get` and run the example without a checkout, local replace directive, internal imports or credentials.
- **Rationale:** The existing fixture demonstrates public API usage with a local checkout.
- **Delivered by:** DX1. **Verified by:** `examples/sdk-external/verify-published.sh` and the `published-module` workflow on `v0.1.0`.

### REQ-SDK-11 — First successful run
When using the guide with a supported Go toolchain installed, a first-time external developer shall reach a successful workflow and read its typed output in under five minutes from the first installation command. Record elapsed time, version, commands and observed friction.
- **Rationale:** A timed independent walkthrough tests discoverability.
- **Delivered by:** DX1. **Verified by:** partially, by `examples/sdk-external/verify-published.sh` (scripted, not a person). The external walkthrough is pending.

### REQ-SDK-12 — Usable examples and diagnostics
The SDK guide shall include a minimal idiomatic example using public builders, explicit limits and typed results, a failing example with a clear fix, and equivalent CLI and Editor instructions. Release verification shall check the canonical graph and result across supported surfaces.
- **Rationale:** Keep boilerplate low and detect differences before shipping.
- **Delivered by:** DX1. **Verified by:** `TestSDKAndCLIRunTheSameWorkflow`, `TestMissingToolFailsBeforeTheRunStarts`, `TestExportWritesTheSameDefinitions`. The Editor's import is not covered.
