# Model routing and evaluation

WEE treats model choice as a versioned, measurable decision. A Worker may start
with a cheaper model and declare an ordered cascade. A Contract violation can
move the next attempt to the next tier; a transient provider failure retries on
the same tier. The event log records the attempt, model, cost, tokens, and
escalation, so the result can be audited without inference from the final text.

`wee eval` asks a counterfactual question: what would a candidate model have
produced for the exact inputs a Worker already saw? It rebuilds those inputs
from content hashes, does not change the original execution or cache, and
persists a scorecard with Contract pass rate, agreement paths, Wilson interval,
cost, latency, and tokens. Agreement means “same as the recorded model”; it is
not an independent correctness label.

```sh
wee eval reviewer@1.2.0 \
  --reference openai:gpt-4.1 \
  --candidate openai:gpt-4o-mini \
  --candidate local-mlx:mlx-community/Qwen3-4B-4bit \
  --agree verdict --max-cost 0.10
```

The cheapest candidate is only proposed when it meets the configured pass-rate
and lower-bound agreement thresholds. WEE never changes the Worker definition
automatically.

## Data and independent labels

`wee dataset export` writes JSONL rows for production invocations and
counterfactual results. Hashes and provenance are included by default; raw
artifact content requires `--include-content`. An Evaluations-compatible
report can be produced with independently reviewed annotations:

```sh
wee eval reviewer@1.2.0 ... \
  --annotations annotations.json \
  --rubric-version issue-triage-v1 \
  --labeled-report evaluations.json
```

The production decision is never substituted for an annotation. Cases without
an independent annotation do not become labeled quality claims.

## Reviewed datasets

The [E1 commands](../cli-reference.md#wee-dataset) create a dataset from recorded Worker runs.
Review and correct examples in the CLI or Datasets view, then freeze a version. Unlike the default
routing export, `wee dataset export --dataset reviews@v1 --split train` includes actual content.
Check permissions and sensitive data before sharing. Use `wee eval --dataset reviews@v1 --split validation`
with your Worker and candidate options to compare models during development. Reserve test for the
final comparison. A corrected example supplies the expected output for that case.

## Watchers

`wee serve` polls GitHub read-only for merge and pull-request events. The
durable ledger deduplicates branch heads and PR `(repository, number, head
SHA)` keys across restarts. Pull-request watches can skip drafts, bots,
documentation-only changes, and oversized diffs; a deterministic exploration
fraction can run a bounded sample of gated events so the gate is measurable.

The watcher starts workflows through the same server path as a manual run. It
does not mutate the forge.
