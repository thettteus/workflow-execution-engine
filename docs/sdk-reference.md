# SDK Reference

Build and run a workflow from a Go program. Use `.AIStep` for a model call and `.Tool` for a
tool step. Each AI step takes a `domain.Worker` definition. An example definition is included with
[PR Review](../examples/pr-review/reviewer.worker.yaml).

## Start with a runnable example

[Issue triage](../examples/sdk-external/README.md) is a complete example in one Go file.
It declares a run input and budget, reads a sample file, validates an AI step's output, and
pauses before writing the result. It shows typed artifacts, approval and resume, and audit replay.
Its fixture provider returns a fixed answer, so it needs no API key and makes no paid call. The real
GitHub Issue Triage experiment is separate from this fixture.

With Go 1.23 or newer, start from an empty directory:

```sh
mkdir wee-quickstart && cd wee-quickstart
go mod init example.com/wee-quickstart
curl -fsSLO https://raw.githubusercontent.com/thettteus/workflow-execution-engine/v0.1.0/examples/sdk-external/main.go
go get github.com/thettteus/workflow-execution-engine@v0.1.0
go mod tidy
go run . -approve
```

The run prints its events, then `classification: bug`, read through `sdk.Artifact`. It pauses before
writing `triage-label.txt` and, with `-approve`, approves that write and finishes. Without `-approve`
it stops at the pause and writes nothing.

### Run the same workflow from the CLI or the Editor

`go run . -export triage` writes the workflow as YAML: `workflow.yaml`, the AI step's definition in
`issue-classifier.worker.yaml`, and the sample `issue.txt`. The `fixture` provider exists only inside
the Go program, so pick a real model with `--model provider:model`. `wee models` lists local ones; the
`openai:` line below needs `OPENAI_API_KEY`.

```sh
cd triage
wee validate workflow.yaml
WEE_WORKSPACE_ROOT="$PWD" wee run workflow.yaml --input issueFile=issue.txt --model openai:gpt-4.1-mini
```

In the Editor, choose **Commands → Import** and open `workflow.yaml`.

### When the run is refused

Remove `tools.Register(filesystem.New(workspace))` from `main.go` and run it again. `Run` refuses to
start and records nothing:

```text
sdk: node "read-issue" uses tool "filesystem", which is not registered; register it in RunOptions.Tools (built-ins: core/tool/filesystem, git, http, terminal)
```

Put the line back. Every tool a `.Tool` step names must be registered in `RunOptions.Tools`.

### Troubleshooting

| Message | Fix |
|---|---|
| `uses tool "…", which is not registered` | Register the tool in `RunOptions.Tools`. `Run` returns this before anything starts. |
| `missing required workflow input: …` | Add the value to `RunOptions.Inputs`. `Wait` returns this error, not `Run`. |
| `no provider registered as "…"` | Register that provider in `RunOptions.Providers`, or set `RunOptions.Model`. |
| `missing go.sum entry` | Run `go mod tidy` after `go get`. |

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
| `.Budget(domain.Budget)` | sets the Budget; required, as in YAML, so `.Build()` fails without it. A zero field means no limit in that dimension: `domain.Budget{}` runs with no limits and no transient retries |
| `.Input(domain.InputDecl)` | declares a workflow input, the same entry as YAML `inputs`; steps read it as `"${input:name}"` and `RunOptions.Inputs` supplies the value |
| `.AIStep(nodeID, w)` | adds an AI step after the current steps |
| `.Worker(nodeID, w)` | the same as `.AIStep`, named after the Worker definition it takes |
| `.Tool(nodeID, tc)` | adds a tool-backed node depending on the current frontier |
| `.Parallel(specs...)` | adds several nodes each depending on the current frontier; frontier becomes all of them |
| `.Merge(nodeID, w, from...)` | adds a worker-backed node fanning in from `from` (or the whole frontier if omitted) |
| `.Revise(nodeID, workerNodeID)` | names the upstream AI step that runs again when a reviewer requests changes at `nodeID`'s approval checkpoint; `.Build()` checks that it is upstream |
| `.Build()` | validates and returns the compiled `*sdk.Workflow`, or the first error recorded along the way |

`.Build()` runs the same checks `wee run` runs before a workflow file executes: the workflow schema, then
the graph (unknown or orphaned nodes, cycles, undeclared `${input:...}` references, revise targets). It also
compiles each Worker's Contract `outputSchema`, which the engine would otherwise compile only after the
model call. A typo such as `Merge("summary", w, "clasify")` fails here with the same message
`wee validate` prints:

```text
sdk: workflow graph is invalid:
  - /edges/0/from: edge 0 from references unknown node "clasify"
  - /nodes/0: node "classify" is an orphan (no edges in or out)
  - /nodes/1: node "summary" is an orphan (no edges in or out)
```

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
| `Tools` | empty registry | sandboxed tool registry for tool-backed nodes — wire built-ins yourself if the workflow has any; `Run` returns an error before anything starts if a tool step's tool is missing |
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

## Paused runs and approvals

A tool call that changes files, commits, or publishes pauses the run until a person approves it
(REQ-RUNTIME-07). For example, every terminal call counts as a change, and so do git `add`, `commit`, and
creating a branch. A paused run
ends with `State == domain.ExecutionPaused`, and `Wait` returns an error that matches
`engine.ErrApprovalRequired`. Approve or reject it from Go:

```go
result, err := exec.Wait()
if errors.Is(err, engine.ErrApprovalRequired) {
    pending, err := exec.PendingApprovals()      // which step, which tool, and the change it would make
    if err != nil { /* ... */ }
    for _, a := range pending {
        fmt.Println(a.NodeID, a.Tool, a.Mutation)
    }
    exec, err = exec.Approve(ctx, pending[0].CheckpointID)  // or exec.Reject(ctx, id, "reason")
    if err != nil { /* ... */ }
    result, err = exec.Wait()                    // the resumed run; finished steps are not run again
}
```

`Approve` and `Reject` return the resumed `*Execution`, with the same `ID` and its own `Events()` and
`Wait()`. If the run reaches another step that changes something, it pauses again and the new `Execution`
has its own checkpoint to decide. After a rejection, the step never runs and `Wait` returns an error
matching `engine.ErrApprovalRejected`. To skip approvals for a program that is meant to run unattended,
set `RunOptions.AllowMutationsWithoutApproval`.

## Run on a local model

Use `sdk.DiscoverLocalModels(ctx)` to get the same model list as `wee models`. The example below uses a model listed by Ollama.

```go
exec, err := wf.Run(ctx, sdk.RunOptions{
    Model: &sdk.ModelChoice{Provider: "local-ollama", ID: "qwen3:4b"},
})
```

## Drafting a workflow from a description — `sdk.Author`

`sdk.Author` asks a model to draft a workflow, or to revise one you already built. It returns a `Draft`
for you to review. Nothing in it has run: authoring never runs the workflow, calls its tools, grants
permissions or approves a checkpoint ([ADR 0024](adr/0024-ai-authoring-boundary.md)).

```go
draft, err := sdk.Author(ctx, "Read issue.txt, classify it, and save the label.", sdk.AuthorOptions{
    Model:          sdk.ModelChoice{Provider: "openai", ID: "gpt-4.1"},        // drafts the workflow
    ExecutionModel: &sdk.ModelChoice{Provider: "openai", ID: "gpt-4.1-mini"}, // new AI steps run on this
    MaxTokens:      20000,                                                   // authoring budget, required
})
if err != nil { /* ... */ }
for _, p := range draft.Problems { fmt.Println("problem:", p) }
for _, c := range draft.Changes  { fmt.Println(c.Op, c.Target, c.Concern, c.Detail) }

wf, err := sdk.Accept(*draft.Draft) // checks the bundle again; still does not run it
```

- `AuthorOptions.Model` and the budget (`MaxTokens` or `MaxCostUSD`) are for authoring only. Any
  configured provider works, hosted or local. Small local models produce drafts that need careful review.
- `AuthorOptions.Base` revises an existing `*Workflow`. The model returns only the parts it changes, and every
  other part stays as it was. `Draft.Changes` lists only what changed, with budget, tool, approval and model
  changes first.
- `Draft.Reply` is what the model says about the draft. When it only answered a question, `Draft.Unchanged` is
  true and `Draft.Draft` is what it started from.
- `Draft.Problems` lists what WEE rejected, one actionable line each. `Draft.Valid()` is true only when it
  is empty. `Draft.Provenance` records the authoring model, tokens and cost, never keys.
- A `Bundle` is a workflow and its Workers. `(*Workflow).Bundle()` gives yours; `sdk.Accept` turns a
  reviewed bundle into a runnable `*Workflow`.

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

## Evaluating models on recorded runs

Runs started from the SDK are recorded like any other, so `eval.Run` (package `core/eval`, the engine
behind `wee eval`) can replay a Worker's recorded inputs against candidate models and score them against
what was recorded:

```go
rep, err := eval.Run(ctx, ".workflow", providers.Default(), eval.Options{
    Worker:     "reviewer@1.2.0",
    Candidates: []domain.ModelConfig{{Provider: "local-ollama", Model: "qwen3:4b"}},
    Agree:      []string{"verdict"},      // JSON paths compared with the recorded output
    MaxCostUSD: 0.50,                     // stops dispatching once spend reaches it
})
if err != nil { /* ... */ }
for _, s := range rep.Scores {
    fmt.Printf("%s/%s pass=%.0f%% agreement=%.0f%% [%.0f–%.0f]\n", s.Provider, s.Model,
        100*s.PassRate, 100*s.Agreement, 100*s.AgreementLow, 100*s.AgreementHigh)
}
fmt.Println(rep.Recommendation)            // a proposal; no Worker is changed
```

`EvaluationAnnotation` and `SaveEvaluationAnnotation` record independent ground truth for a saved
evaluation and refresh its labeled report without calling a model. Expected labels are `A` (approve), `B`
(comment), and `C` (request-changes).

## Related

- [examples/sdk-external](../examples/sdk-external) — complete, credential-free SDK example in a separate Go module
- [concepts/workflow.md](concepts/workflow.md) — the two doors into the same room, YAML and SDK
- [concepts/worker.md](concepts/worker.md) — what a `domain.Worker` passed to `sdk.Worker(...)` must contain
- [cli-reference.md](cli-reference.md) — the equivalent `wee run`/`wee inspect` flow for a YAML-authored workflow
