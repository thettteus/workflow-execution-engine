# pr-review model proof

Can a cheaper model give the same review verdict as `gpt-4.1` on the same pull request? This folder answers
that for the `reviewer@1.2.0` step of [pr-review](../README.md). Every step can be re-run, and every number in
the generated `REPORT.md` can be traced back to a recorded run that `wee replay` verifies.

This folder holds only the scripts. A proof's data lives in its own folder, named by `PROOF_DIR`
(default: this folder, where the data files are ignored by git): you write `repos.txt` and
the workspace annotation store, and the scripts write `prs.tsv`, `workspace/`, and `REPORT.md`.

**What it measures.** Agreement: whether a candidate model returns the same `verdict` as the reference model
on the exact input the step saw. It does not measure correctness, since both models can be wrong in the same way.
For that, a person reads the diff and records a verdict in Evaluations, apart from both models.

## Steps

Run from the repository root after `make build`. Only steps 3 and 4 call a paid model, and each has a spend cap.

| # | Command | Cost | Leaves |
| --- | --- | --- | --- |
| 1 | Write `repos.txt`, then `examples/pr-review/proof/select-prs.sh` | free | `prs.tsv`: every PR looked at, included or excluded, with the reason |
| 2 | Review `prs.tsv` and approve the list | free | |
| 3 | `examples/pr-review/proof/run-reference.sh --yes` | ≤ US$ 0.40 | `workspace/executions/`: one recorded `gpt-4.1` run per PR |
| 4 | `./wee eval reviewer@1.2.0 --workspace examples/pr-review/proof/workspace --reference openai:gpt-4.1 --candidate openai:gpt-4o-mini --candidate local-mlx:mlx-community/Qwen3-4B-4bit --agree verdict --max-cost 0.10` | ≤ US$ 0.10 | `workspace/evaluations/<id>.json` |
| 5 | Read disagreements and label them in the Evaluations UI, or run `wee eval annotate <report-id>` | free | independent ground truth and a labeled report |
| 6 | `examples/pr-review/proof/render-report.sh` | free | `REPORT.md` |

Step 4 needs a local MLX server for the local candidate:
`mlx_lm.server --model mlx-community/Qwen3-4B-4bit --port 8080`. Without `--yes`, step 3 only prints its plan.
It skips PRs that already have a succeeded run, so it can be resumed.

## Annotations

The canonical annotation store is `workspace/evaluations/annotations/<report-id>.json`. The UI writes it
when a reviewer selects `Approve (A)`, `Comment (B)`, or `Request changes (C)` and gives a reason. The CLI
equivalent is:

```bash
./wee eval annotate <report-id> --workspace examples/pr-review/proof/workspace \
  --execution <execution-id> --node review --expected approve \
  --reason "The changed test intentionally asserts a Redis glob pattern."
```

**Download labeled report** in Evaluations renders the current annotations. The CLI also writes
`workspace/evaluations/<report-id>.labeled.json` when it saves a verdict. The report renderer accepts the
old `annotations.tsv` format when the canonical annotation file is absent.

## Sample filters

`select-prs.sh` reads `repos.txt` (one `owner/repo` per line) and includes a PR when it is merged, not a
draft, not opened by a bot, changes only `.go` files, and stays within 6 files and 300 changed lines. It
takes at most 2 PRs per repository, so no codebase dominates. The flags change these limits: `--min-lines N`
sets a floor, `--any-language` drops the `.go` rule, and `--max-total N` stops after N included PRs, taking
repositories in `repos.txt` order. The header of `prs.tsv` records the flags used.

To run the same proof on another sample without touching this one, point every script at another folder with
`PROOF_DIR`. That folder holds its own `repos.txt`, and the scripts write `prs.tsv`,
`workspace/`, and `REPORT.md` there.

## Integrity

`check-reference-runs.sh` passes only when at least 15 distinct PRs succeeded on a fetched diff (HTTP 200),
the recorded spend of every run, failed ones included, is within US$ 0.40, and `wee replay` verifies every
hash chain. `render-report.sh` includes its output in the report.

A run's snapshot records the Worker definition and its hash, the model, and the PR URL. Its event log records
the fetched diff and the answer by content hash, and the files sit in `workspace/artifacts/`. A rerun of
`wee eval` with `--execution <id>` (repeatable) evaluates only the named runs, and the report keeps that list.

## Report views

`REPORT.md` shows the scorecard (Contract pass rate, agreement with its 95% Wilson interval, cost,
latency, and tokens), then every case in three groups: disagreements first, then Contract failures, then agreements.
After the groups, it breaks agreement down by repository and by the reference model's verdict. Each case
links to its pull request and names the execution to open with `wee inspect <id> --node review`.
The renderer reads the saved annotations for the selected report and includes their source and reasoning.

## Walk through saved evidence

From the repository root, with the UI and CLI built, use the existing proof workspace:

```bash
examples/pr-review/proof/check-reference-runs.sh
./wee inspect pr-review-20261209T162631-9017db --workspace examples/pr-review/proof/workspace --node review
./wee serve --workspace examples/pr-review/proof/workspace --ui-dir ui/dist
```

Open the URL printed by the server, select **Evaluations**, and open
`reviewer-20261209T162948-b1d853`. Compare the reference and candidate costs in the summary.
Select **Open dataset** to see the recorded verdicts and their reasons. Filter by **Comment** to find
PostHog PR #150105, expand its row, and use **Open recorded run** to trace the case back to its input.
Use **Back to results** to return to the scorecard. **Download labeled report** is available for
sharing the same evidence as JSON. This walkthrough reads saved evidence without making model calls.

To regenerate the complete proof after the walkthrough has added a stopped report, select the main
scorecard explicitly:

```bash
examples/pr-review/proof/render-report.sh examples/pr-review/proof/workspace/evaluations/reviewer-20261209T162948-b1d853.json
```
