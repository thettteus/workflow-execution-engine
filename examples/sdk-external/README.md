# Issue triage with the Go SDK

This directory is a separate Go module. It consumes WEE through the public
packages instead of importing application internals or relying on the
repository's root module.

The workflow takes a file path as a run input, reads a sample issue using a
filesystem tool, and passes the result to an AI step. The step's output schema
limits the label to `bug`, `feature`, `docs`, or `other`. The final tool step
proposes writing the label to `triage-label.txt` and pauses for approval.

The fixture provider checks that it received the sample issue and returns a
fixed classification. The SDK runs the real graph, output validation, approval,
and event logging without API keys or paid model calls.

## Run it

From this directory, use Go 1.23 or newer.

```sh
go test ./...
go run .
go run . -approve
```

Each invocation prints its temporary workspace and execution ID, the live
events, and the typed classification. `go run .` leaves the run paused and
`triage-label.txt` is absent. `go run . -approve` starts a fresh run, explicitly
approves the checkpoint it reaches, and writes `bug` to the label file. The
resumed execution keeps its original ID.

The example leaves its temporary workspace available for inspection. From the
repository root, copy the execution ID and workspace path from the output to
replay the recorded run without calling a model.

```sh
go run ./cli replay YOUR_EXECUTION_ID --workspace YOUR_WORKSPACE_PATH
```

## Adapt it

- Set a budget with `.Budget` and declare each run input with `.Input`.
- Register the tools and providers in `RunOptions` and supply input values there.
- Use `sdk.Artifact[T]` to decode a completed step's output, even while a later step is paused.
- Read `PendingApprovals()` and let your caller decide whether to call `Approve` or `Reject`.
  Continue from the `*sdk.Execution` returned by that decision.

The `replace` directive in `go.mod` points at the checked-out WEE module so the
example and its tests use the same SDK revision as this checkout. In your own
module, you can pin a published tag or a Git commit instead.

[Complete Go example](main.go) · [SDK reference](../../docs/sdk-reference.md)
