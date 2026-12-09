# SDK Reference

`EvaluationAnnotation` and `SaveEvaluationAnnotation` record independent
ground truth for a saved evaluation and refresh its labeled report without
calling a model. Expected labels are `A` (approve), `B` (comment), and `C`
(request-changes).

Build and run a workflow from a Go program. Use `.AIStep` for a model call and `.Tool` for a
tool step. Each AI step takes a `domain.Worker` definition. An example definition is included with
[PR Review](../examples/pr-review/reviewer.worker.yaml).

## Building a graph — `sdk.New(...).Build()`

`Builder` tracks a **frontier**: the set of nodes a subsequent step depends on. `Worker`/`Tool` add one node
after the frontier (the common linear case); `Parallel` fans out into several; `Merge` fans a multi-node
frontier back into one.

```go
wf, err := sdk.New("pr-review", "1.0.0").
    Budget(budget).
    Parallel(
        sdk.Worker("review-security", secReviewer),
        sdk.Worker("review-style", styleReviewer),
        sdk.Worker("review-correctness", correctReviewer),
    ).
    Merge("fix", fixer).
    Tool("test", testRun).
    Tool("commit", commit).
    Build()
```

The example runs three review steps in parallel, then passes their outputs to the fix step.

| Method | Effect |
|---|---|
| `sdk.New(id, version)` | starts a builder |
| `.Budget(domain.Budget)` | sets the required Budget field |
| `.AIStep(nodeID, w)` | adds an AI step after the current steps |
| `.Worker(nodeID, w)` | the same as `.AIStep`, named after the Worker definition it takes |
| `.Tool(nodeID, tc)` | adds a tool-backed node depending on the current frontier |
| `.Parallel(specs...)` | adds several nodes each depending on the current frontier; frontier becomes all of them |
| `.Merge(nodeID, w, from...)` | adds a worker-backed node fanning in from `from` (or the whole frontier if omitted) |
| `.Revise(nodeID, workerNodeID)` | names the upstream AI step that runs again when a reviewer requests changes at `nodeID`'s approval checkpoint; graph validation (`wee validate`) checks that it is upstream |
| `.Build()` | validates and returns the compiled `*sdk.Workflow`, or the first error recorded along the way |

`(*Workflow).Definition()` returns the built `domain.Workflow`, which hashes and serializes exactly like the
same workflow written in YAML. `sdk.DescribeWorker(w, description)` returns a copy of a Worker with a
description for people reading the workflow; the description is kept in the definition but never sent to
the model.

`sdk.Worker(nodeID, w)` / `sdk.Tool(nodeID, tc)` (package-level, not `*Builder` methods) build a `Spec` for
use inside `Parallel` — the node id and the Worker are separate; the graph node references the Worker by
`"id@version"`, matching how a YAML `node.worker` field works. A duplicate node id anywhere in the chain is
recorded as the builder's error and surfaced at `Build()`, not panicked immediately — so a long builder
chain fails once, at the end, with one clear message rather than a stack trace mid-chain.

## Running it — `(*Workflow).Run`

```go
exec, err := wf.Run(ctx, sdk.RunOptions{})   // zero value works: ".workflow", default providers, no tools
if err != nil { /* ... */ }

for ev := range exec.Events() {              // live stream — best-effort, see below
    fmt.Println(ev.Type, ev.NodeID)
}
result, err := exec.Wait()                   // blocks for the final result
```

`RunOptions` fields, all optional:

| Field | Default | Meaning |
|---|---|---|
| `Workspace` | `".workflow"` | state directory (executions, artifacts, cache) |
| `Model` | per-step model | use one model for all AI steps |
| `Providers` | `providers.Default()` | resolves hosted and discovered local providers |
| `Tools` | empty registry | sandboxed tool registry for tool-backed nodes — wire built-ins yourself if the workflow has any |
| `Concurrency` | engine default | max nodes to run in parallel |
| `Cache` | on | node cache mode |
| `Inputs` | none | values for the workflow's declared inputs, as `wee run --input name=value` passes them |
| `AllowMutationsWithoutApproval` | `false` | lets tool calls that change files or publish run without a human approval; by default the run pauses for one |

`Run` returns immediately with an `*Execution`; the run itself happens on a background goroutine, the same
`engine.Scheduler` `wee run` uses underneath.

- `Execution.Events() <-chan domain.Event` — a **best-effort** live view: if the consumer falls behind the
  256-event buffer, events are dropped from this channel, not from the record. The event log is always the
  complete, ordered source of truth (PRIN-02) — readable via `core/replay` regardless of whether anything
  ever read the channel.
- `Execution.Wait() (*engine.Result, error)` — blocks until the run finishes. Independent of `Events()`:
  calling only `Wait()` and never draining the channel is fine.

## Run on a local model

Use `sdk.DiscoverLocalModels(ctx)` to get the same model list as `wee models`. The example below uses a model listed by Ollama.

```go
exec, err := wf.Run(ctx, sdk.RunOptions{
    Model: &sdk.ModelChoice{Provider: "local-ollama", ID: "qwen3:4b"},
})
```

## Reading a result — `sdk.Artifact[T]`

```go
type reviewResult struct {
    Verdict string   `json:"verdict"`
    Issues  []string `json:"issues"`
}

out, err := sdk.Artifact[reviewResult](exec, "review-security")
```

`Artifact[T]` (REQ-SDK-02) waits for the run, finds the named node's stored output by hash, and unmarshals
it into `T`. Because the artifact was already validated against the node's Contract before it was ever
stored (REQ-CONTRACT-01), `T` only needs to describe the shape you want in Go — the schema enforcement
already happened. A node that failed, was skipped, or produced no artifact is a returned `error`, not a
zero value silently standing in for "didn't run."

## Related

- [examples/sdk-external](../examples/sdk-external) — separate-module consumer smoke test with a credential-free fixture provider
- [concepts/workflow.md](concepts/workflow.md) — the two doors into the same room, YAML and SDK
- [concepts/worker.md](concepts/worker.md) — what a `domain.Worker` passed to `sdk.Worker(...)` must contain
- [cli-reference.md](cli-reference.md) — the equivalent `wee run`/`wee inspect` flow for a YAML-authored workflow
