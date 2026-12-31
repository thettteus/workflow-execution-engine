# CLI Reference

Every `wee` command and its flags. Each command prints the same help with `-h` or `--help`.

## `wee init`

Creates `.workflow/` (state directory) and an `examples/` folder with a minimal `hello.yaml` and its
Worker. The example names no model, so you choose one when you run it. **Existing files are never
overwritten** — safe to run in a directory that already has an `examples/` of its own.

```sh
wee init
wee run examples/hello.yaml --model provider:model
```

No flags besides `-h`.

## `wee cli`

Runs the zero-config CLI experience: a temporary tool-only workflow, rendered with the human Lip Gloss
status view, no provider key required. The temporary workspace is removed unless `--keep` is set.

| Flag | Default | Meaning |
|---|---|---|
| `--keep` | | keep the generated temporary workflow/workspace so follow-up inspect/replay commands can be run |
| `-h`, `--help` | | help for cli |

```sh
wee cli
wee cli --keep
```

## `wee validate <workflow.yaml>`

Checks a workflow file two ways: against the JSON Schema (shape, required fields, exactly-one-of
`worker`/`tool` per node), then against the graph rules (no cycles, every edge resolves). Problems are
reported with source line numbers.

| Flag | Default | Meaning |
|---|---|---|
| `-h`, `--help` | | help for validate |

**Exit codes:** `0` valid, `3` invalid.

```sh
wee validate examples/hello.yaml
```

## `wee models`

Lists the models of the local servers that are running, in three groups: for AI steps, for a search by
meaning (`embedding`), and for the order of a search (`reranker`). The groups come from
what the server says, or else from the names, so any model can go in any place. Copy a listed `provider:model` value to `wee run --model`, or to
an input that asks for a model. `wee models --json` gives the server addresses and model IDs as JSON.

## `wee run <workflow.yaml>`

Assembles the engine from the workflow file and its sibling Workers, executes the graph, and streams
events as they happen. With `--json` it emits line-delimited event JSON — the same stream the UI's
WebSocket transport consumes (ADR 0010).

| Flag | Default | Meaning |
|---|---|---|
| `--budget` | `0` | override the workflow's max cost in USD (`0` = use the workflow's own; see [concepts/budget.md](concepts/budget.md) — this can loosen or tighten, no one-way ratchet). With `--resume` it raises the cost limit of that run, and must be above both the present limit and what the run spent. A token or time limit is raised in the app |
| `--cache` | `"on"` | cache mode: `on` \| `off` \| `readonly` |
| `--concurrency` | `0` | max nodes to run in parallel (`0` = engine default) |
| `--input`, `-i` | | workflow input `KEY=VALUE` (repeatable — see [concepts/workflow.md](concepts/workflow.md)'s Inputs section, REQ-INPUT-01) |
| `--json` | | emit line-delimited event JSON instead of live status |
| `--model` | | run every AI step on one model, as `provider:model`; the provider is `openai`, `anthropic`, a local server that `wee models` lists, or a model connection id from Settings (see [local-models.md](local-models.md), REQ-MODEL-07). Needed when a step names no model |
| `--keep-step-models` | | with `--model`: an AI step that names its own model keeps it |
| `--resume` | | resume a prior execution by id instead of starting fresh; `--cache` applies to the rest of it |
| `--workspace` | `".workflow"` | workspace state directory |
| `--allow-mutations-without-approval` | | explicitly allow mutating tool calls without approval checkpoints |
| `-h`, `--help` | | help for run |

**Exit codes:** `0` success, `1` node failure, `2` budget exceeded, `3` validation error (including a
missing required Input, an AI step without a model, or a search model that does not answer: nothing ran),
`130` SIGINT.

```sh
wee run examples/hello.yaml --model openai:gpt-4o-mini
wee run workflow.yaml --budget 0.01 --json > run.ndjson
wee run workflow.yaml --resume exec-abc123
wee run workflow.yaml --resume exec-abc123 --budget 0.50
wee run examples/bug-investigation/workflow.yaml --input logPath=/var/log/app.log
wee run workflow.yaml --model local:mlx-community/Qwen3-4B-4bit
wee run workflow.yaml --model openai:gpt-4o-mini --keep-step-models
```

When a step names no model and `--model` is absent, the run stops before it starts and lists the models that
you can choose now. A resume uses the model of the run it continues, so it needs no `--model`.

`wee run` resolves providers from the workspace settings, like `wee serve`: a Worker or `--model` can name
any model connection saved there (REQ-CLI-06). A `wee.yaml` that names `${WEE_WORKSPACE_ROOT}` gets the workspace
root saved there too, unless the variable is set for the command.

## `wee eval <worker@version>`

Answers "would another model have given the same answer?" from runs you already recorded. Eval finds
every recorded run in which the AI step finished, rebuilds the exact input it saw from the workspace
(nothing is fetched again), and runs that input on each candidate model with the step otherwise
unchanged. An input that ran more than once counts once. Every case compares with one model: when the
recorded runs were answered by more than one, eval names them and asks you to choose with `--reference`,
so a scorecard never mixes them.

For each candidate it reports how many outputs passed the Contract, how many agreed with the recorded
output on the `--agree` fields, with a 95% interval, and the mean cost and latency. An output that fails
the Contract counts as a disagreement. Agreement compares with the model that ran: it says whether the
candidate would have produced the same answer, not whether either answer was right.

The report is kept in `.workflow/evaluations/`. Eval proposes the cheapest candidate that reaches
`--min-pass` and shows `--min-agree` with 95% confidence, meaning the low end of its interval reaches it,
as a next version of the step. A few lucky cases are not enough: one case out of one has an interval of
21%–100%. For each candidate the report says how many cases at its current agreement would show
`--min-agree`, and when none qualifies it names the closest. Eval changes nothing: recorded runs, the
cache, and the step's definition stay as they were (REQ-ROUTE-04..07).

| Flag | Default | Meaning |
|---|---|---|
| `--candidate` | | a model to try, as `provider:model`, with the same providers as `wee run --model` (repeatable) |
| `--reference` | | compare only with the runs this model answered, as `provider:model`; needed when the runs used more than one model |
| `--execution` | | evaluate only this recorded execution, by id (repeatable); the report keeps the list, and an id without a finished run of the step is an error |
| `--agree` | | output field to compare with the recorded output, such as `verdict`; dots reach nested fields and numbers index lists, as in `issues.0.severity` (repeatable) |
| `--max-cost` | `0.5` | stop starting calls once spend reaches this many USD; a call already started finishes |
| `--min-pass` | `0.9` | Contract pass rate a proposed model must reach, from 0 to 1 |
| `--min-agree` | `0.8` | agreement a proposed model must show with 95% confidence (the low end of its interval), from 0 to 1 |
| `--json` | | print the report as JSON |
| `--workspace` | `".workflow"` | workspace state directory |
| `--annotations` | | JSON file of independent `LabeledAnnotation` records; requires `--labeled-report` and `--rubric-version` |
| `--labeled-report` | | write an Evaluations-compatible labeled report; cases without annotations are excluded |
| `--rubric-version` | | version of the independent rubric used by `--annotations` |
| `--dataset` | | evaluate only one split of a frozen dataset version, as `<id>@v<N>`; the report names the version and digest, and `--labeled-report` fills its dataset block from the manifest |
| `--split` | | split of `--dataset` to evaluate: `train`, `validation`, or `test` |
| `-h`, `--help` | | help for eval |

**Exit codes:** `0` done, `2` stopped at `--max-cost` with calls not started (the report is marked
`partial`), `3` invalid arguments or an offline local model server, `130` Ctrl+C. After Ctrl+C the report
is still kept, marked `partial` and `cancelled`, with what was spent; a call cut short has no known cost.

```sh
wee eval reviewer@1.2.0 --candidate openai:gpt-4o-mini --agree verdict
wee eval reviewer@1.2.0 --reference openai:gpt-4.1 --candidate openai:gpt-4o-mini \
  --candidate local-mlx:mlx-community/Qwen3-4B-4bit --agree verdict --max-cost 0.10 --json > report.json
wee eval reviewer@1.2.0 --reference openai:gpt-4.1 --candidate openai:gpt-4o-mini --agree verdict \
  --annotations annotations.json --rubric-version issue-triage-v1 --labeled-report evaluations.json
wee eval reviewer@1.2.0 --candidate openai:gpt-4o-mini --agree verdict --dataset reviews@v1 --split test
```

### `wee eval annotate <report-id>`

Records independent ground truth for one saved case and refreshes the labeled
report without rerunning a model. Use `--expected approve`, `comment`, or
`request-changes` (also accepted as `A`, `B`, or `C`), plus an auditable
`--reason`. The case must be one the report evaluated.

| Flag | Default | Meaning |
|---|---|---|
| `--execution` | — | recorded execution id of the case (required) |
| `--node` | `review` | AI node id of the case |
| `--expected` | — | ground truth: `approve`, `comment`, `request-changes`, or `A`/`B`/`C` |
| `--reason` | — | auditable reason for the label (required) |
| `--source` | `human` | who produced the label: `human`, `fixture`, or `reviewed-teacher` |
| `--group` | `pr-review` | dataset group the case belongs to |
| `--cohort` | `test` | dataset cohort the case belongs to |
| `--rubric-version` | `pr-review-verdict-v1` | version of the rubric the reviewer followed |
| `--workspace` | `.workflow` | workspace state directory |

```bash
wee eval annotate eval-20261209T162631-9017db \
  --workspace examples/pr-review/proof/workspace \
  --execution pr-review-20261209T162631-9017db --node review \
  --expected approve --reason "The changed test intentionally asserts a Redis glob pattern."
```

The annotation file is a JSON array with `executionId`, `node`, `group`, `cohort`, `expected`, `source`,
and `reason`; `expected` and optional observed labels use `A`, `B`, or `C`. These labels must be independently
reviewed. The production model's prior decision is never used as a label.

## `wee dataset`

Builds a reviewed dataset from one Worker's recorded runs, freezes it into immutable versions, and
exports them. Every subcommand accepts `--workspace` (default `.workflow`). Reviews and versions are
stored under `<workspace>/datasets/<id>/`; recorded runs are never changed.

| Command | What it does |
|---|---|
| `wee dataset create <id> --worker <worker@version>` | creates a dataset; `--group-input <name>` groups runs that share that workflow input value (default: each run is its own group) |
| `wee dataset examples <id>` | lists each distinct example: id, current review, group, source run/node, model, and duplicate count |
| `wee dataset review <id> <example-id> approve\|reject\|correct` | appends a decision; `reject` and `correct` need `--reason`, and `correct` needs `--corrected <file>` with the output the Worker should have produced (checked against its Contract) |
| `wee dataset freeze <id>` | writes the next version from approved and corrected examples; `--validation` and `--test` (0–1) reserve the newest groups, whole groups at a time |
| `wee dataset versions <id>` | lists frozen versions with split counts, exclusions, and digest |

```sh
wee dataset create reviews --worker reviewer@1.2.0 --group-input pr
wee dataset examples reviews
wee dataset review reviews 3f9a… correct --reason "missed a defect" --corrected fixed.json
wee dataset freeze reviews --validation 0.1 --test 0.2
```

### `wee dataset export`

With a Worker ref, exports one JSONL row per successful production invocation and per persisted
counterfactual evaluation result for the Worker. Hashes and provenance are included by default;
artifact content is excluded unless `--include-content` is explicitly provided.

With `--dataset <id>@v<N> --split <split>`, exports that frozen version's rows of one split for training:
dataset id, version, digest, example id, split, Worker, provider and model, source run and node, input
content, reviewed output content, and review decision. Every artifact is checked against its recorded
hash; on any failure nothing is written.

| Flag | Default | Meaning |
|---|---|---|
| `-o`, `--output` | stdout | write JSONL to a file instead of stdout |
| `--include-content` | | Worker export only: include input and output artifact content; use only for a trusted destination |
| `--dataset` | | frozen version to export, as `<id>@v<N>` (always includes content) |
| `--split` | | split of `--dataset`: `train`, `validation`, or `test` |
| `-h`, `--help` | | help for dataset export |

```sh
wee dataset export reviewer@1.2.0 --workspace .workflow -o reviewer.jsonl
wee dataset export reviewer@1.2.0 --include-content > reviewer-with-content.jsonl
wee dataset export --dataset reviews@v1 --split train -o train.jsonl
```

## `wee watch`

Manages the durable GitHub watches owned by `wee serve`. The service performs polling and keeps the
deduplication ledger; the CLI is a client of that same API.

Subcommands are `wee watch list`, `wee watch create`, `wee watch check`, `wee watch pause`,
`wee watch resume`, and `wee watch delete`. All commands accept
`--server` (default `http://127.0.0.1:7676`). `watch create` accepts
`--event merge|pull_request|issue|workflow_failure`,
`--repo`, `--branch` for merge watches, `--workflow`, `--input`, `--connection`, and `--daily-budget`.
Pull-request watches additionally support `--skip-draft`, `--skip-bots`, `--skip-docs-only`,
`--max-diff-lines`, and `--exploration`. An `issue` watch starts one run per issue opened after the watch,
and a `workflow_failure` watch one per attempt of a CI run that fails after it. Both pass the GitHub URL to
`--input` and support `--skip-bots` and `--exploration`.

```sh
wee watch create --event pull_request --repo acme/app --workflow pr-review --input prUrl \
  --skip-draft --skip-bots --skip-docs-only --max-diff-lines 600 --exploration 0.05
wee watch create --event issue --repo acme/app --workflow issue-triage --input issueUrl --skip-bots
wee watch list
wee watch check acme-app
```

## `wee list`

Lists workflows in this directory and recorded executions.

| Flag | Default | Meaning |
|---|---|---|
| `--workspace` | `".workflow"` | workspace state directory |
| `-h`, `--help` | | help for list |

```sh
wee list
```

## `wee inspect <executionId>`

Reconstructs an execution from its record and lists each node's state, cost, tokens, and artifact hash.
With `--node <id>` it drills into one node: its duration (from the event timestamps) and the full artifact
content.

| Flag | Default | Meaning |
|---|---|---|
| `--node` | | drill into one node's detail and artifact content |
| `--workspace` | `".workflow"` | workspace state directory |
| `-h`, `--help` | | help for inspect |

```sh
wee inspect exec-abc123
wee inspect exec-abc123 --node reviewer
```

## `wee replay <executionId>`

Two distinct modes, never conflated (see [concepts/execution.md](concepts/execution.md)):

- `wee replay <id>` — **audit**: reconstructs the recorded timeline from disk alone, zero model calls, zero
  cost. It then verifies the event log's hash chain (ADR 0007). It prints `integrity: hash chain verified`,
  or `integrity: FAILED — hash chain broken at event line N` and exits `3`.
- `wee replay <id> --execute` — **re-execute**: runs the frozen workflow again; unchanged nodes are served
  from cache, only invalidated nodes re-run. Reports which nodes were cached vs. re-executed. A
  re-executed LLM node's output is **not** guaranteed identical — see [replay-honesty.md](replay-honesty.md).

| Flag | Default | Meaning |
|---|---|---|
| `--execute` | | re-execute the frozen workflow instead of auditing |
| `--workflow` | | with `--execute`: workflow file whose sibling Workers to load for any re-executed node |
| `--workspace` | `".workflow"` | workspace state directory |
| `-h`, `--help` | | help for replay |

```sh
wee replay exec-abc123
wee replay exec-abc123 --execute --workflow workflow.yaml
```

## `wee cache`

List, inspect, or clear the node cache — the record of which node outputs can be reused (REQ-CACHE-04). See
[cache-deep-dive.md](cache-deep-dive.md) for what makes a cache key hit or miss.

| Flag | Default | Meaning |
|---|---|---|
| `--workspace` | `".workflow"` | workspace state directory |
| `-h`, `--help` | | help for cache |

Subcommands:

| Subcommand | Does |
|---|---|
| `wee cache ls` | List every cache entry (key, artifact, cost saved) |
| `wee cache inspect <key>` | Show one cache entry's recorded result |
| `wee cache clear` | Remove every cache entry (artifacts in the store are kept) |

```sh
wee cache ls
wee cache clear
```

## `wee backup`

Create or restore a compressed backup of the workspace state directory: execution snapshots, event logs,
artifacts, cache, and non-secret settings.

| Flag | Default | Meaning |
|---|---|---|
| `--workspace` | `".workflow"` | workspace state directory |
| `-h`, `--help` | | help for backup |

Subcommands:

| Subcommand | Does |
|---|---|
| `wee backup create <archive.tar.gz>` | Create a compressed backup of `--workspace` |
| `wee backup restore <archive.tar.gz>` | Restore a backup into `--workspace`; refuses non-empty destinations without `--force` |

```sh
wee backup create wee-backup.tar.gz --workspace .workflow
wee backup restore wee-backup.tar.gz --workspace .workflow-restored
```

## `wee export <workflow.yaml>`

Bundles a workflow and every Worker it references into one tar of canonical JSON (ADR 0004), importable
elsewhere with identical content hashes. **Secrets never travel** — definitions carry only `${env:...}`
references, never resolved values. Writes to `<id>-<version>.tar` unless `-o` is given.

| Flag | Default | Meaning |
|---|---|---|
| `-o`, `--output` | `<id>-<version>.tar` | output file |
| `-h`, `--help` | | help for export |

```sh
wee export examples/pr-review/workflow.yaml -o examples/templates/pr-review.tar
```

This is exactly how every bundle under `examples/templates/` was produced — the UI's Template gallery
imports them through the same `wee.yaml`-free path `wee run` already resolves against
(`POST /api/templates/{name}/import`), so an exported bundle needing non-default tools still needs its
`wee.yaml` hand-added after import.

## `wee draft <description>`

Asks a model to draft a workflow from a description, or to revise `--base`, and writes the workflow,
its Workers and `authoring.json` (model, tokens, cost; never keys) to a new directory. It lists the
changes, with budget, tool, approval and model changes marked `!`, and every problem WEE found.
**Nothing runs**: drafting never runs the workflow, calls its tools or approves anything
([ADR 0024](adr/0024-ai-authoring-boundary.md)). It never overwrites files, so the base version stays as
it was; accept a draft by running or copying it. Exit code 3 means the draft has problems.

With `--base`, the model returns only the parts it changes, and every other part stays exactly as it was
([ADR 0025](adr/0025-revisions-return-only-what-changes.md)). It also says in a few words what it did. When it
only answers a question, `wee draft` prints the answer and writes nothing.

| Flag | Default | Meaning |
|---|---|---|
| `--model` | | model that drafts the workflow (`provider:model`), hosted or local |
| `--run-model` | | model new AI steps should run on (`provider:model`) |
| `--base` | | `workflow.yaml` to revise; its Workers are read from its directory |
| `-o`, `--output` | | new directory for the draft |
| `--max-tokens` | `30000` | authoring token budget |
| `--max-cost` | `0` | authoring cost budget in USD (0 = tokens only) |
| `--workspace` | `".workflow"` | workspace state directory (for provider connections) |
| `-h`, `--help` | | help for draft |

```sh
wee draft "Read issue.txt, classify it as bug, feature or docs, and save the label." \
  --model openai:gpt-4.1 --run-model openai:gpt-4.1-mini -o triage
wee draft "Use gpt-4.1 for the classifier." --model openai:gpt-4.1 --base triage/workflow.yaml -o triage-v2
```

A capable hosted model drafts reliably. Small local models work, but their drafts need careful review.

## `wee serve`

Starts the local/self-hosted HTTP control plane. It exposes JSON APIs under `/api`, WebSocket execution
events under `/api/executions/{id}/events`, and, with `--ui-dir`, a built UI at `/`.

| Flag | Default | Meaning |
|---|---|---|
| `--addr` | `"127.0.0.1:7676"` | host:port to listen on |
| `--cache` | `"on"` | default cache mode for API-started runs: `on` \| `off` \| `readonly` |
| `--dir` | `"."` | base directory workflow paths resolve against |
| `--public-url` | `""` | the https address a forwarded port gives this server. Its pages may then use the API, which has no login, so keep that port private |
| `--templates` | `""` | directory of `wee export` bundles for the UI Template gallery |
| `--ui-dir` | `""` | serve a built UI directory at `/` |
| `--workspace` | `".workflow"` | workspace state directory |
| `-h`, `--help` | | help for serve |

```sh
wee serve --workspace .workflow --dir . --templates examples/templates --ui-dir ui/dist
```

## Related

- [concepts/](concepts/) — what each noun in this reference (Workflow, Worker, Execution, Budget) means
- [cache-deep-dive.md](cache-deep-dive.md) — `wee cache`'s data model
- [local-models.md](local-models.md) — running Workers on MLX, Ollama, or a llama.cpp server
