# architecture-review

Secondary demo ([VISION.md](../../docs/VISION.md)): `spec -> {backend, frontend, security, performance} ->
merge`. The same parallel-fan-out-then-merge shape as the flagship
([pr-review-autofix](../pr-review-autofix/README.md)), applied to a design spec instead of a PR diff.

```
read-spec -+-> backend        -+
           +-> frontend         |
           +-> security         +-> merge
           +-> performance     -+
```

Four independent reviewers run in parallel, each scoped to see only the spec (`contextPolicy: {mode:
artifacts, params: {artifacts: [read-spec]}}`) — a slow or opinionated sibling can neither bloat nor bias
another (REQ-CTXPOL-01) — feeding a `merge` Worker (the only step that needs to hold all four
views at once) that synthesizes them into one verdict.

## Running it

```sh
wee run workflow.yaml --input specPath=/path/to/spec.md --model provider:model
```

`read-spec` reads its path via `specPath`, a declared workflow input (REQ-INPUT-01, M1.14a) — same pattern
as the other secondary demos. No terminal/git tools are needed here — this workflow never touches a working
tree, only reads one file.

## Expected cost

Five LLM Workers on the model you choose: four reviewers in parallel, and one that merges them. A run on a
[local model](../../docs/local-models.md) costs nothing. A typical run on a small hosted one costs a few cents, comfortably inside the workflow's own `maxCostUsd: 0.30` ceiling. The actual
figure for any specific run is real accounting, not an estimate — see it via `wee inspect <id>` or the UI's
Metrics panel ([concepts/budget.md](../../docs/concepts/budget.md)).
