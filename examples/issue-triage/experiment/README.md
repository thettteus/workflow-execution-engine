# Issue Triage baseline

How often does a small local model give an issue the type its maintainers gave it? The rules below were
written before any result was seen.

## Rules

- **Issues:** public issues from six permissively licensed repositories (cli/cli, fzf, ripgrep, ruff, cobra,
  hugo), each with exactly one type label. Bots, duplicates, untriaged issues, near-empty texts, texts over
  8,000 characters, and issues that mention another sampled issue are left out.
- **Labels:** the maintainers' own GitHub labels, mapped as `bug`, `enhancement`/`feature` → `feature`,
  `doc`/`docs`/`documentation` → `docs`, `question`/`support` → `other`. The model never receives them.
- **Sample:** 480 issues, 120 per type, drawn with a fixed seed and balanced across repositories. Balance makes
  each type measurable; it is not the mix a real repository gets.
- **Splits, by the date the issue was opened:** train up to 2023 (240), validation 2024–2025 (120), test 2026
  (120). **The test split stays sealed for E3.** No result here uses it.
- **Metrics:** accuracy with a 95% Wilson interval, macro F1, recall and precision per type, confusion matrix,
  valid-answer rate, and latency, on validation only.
- **Deferral (decision model):** the lowest confidence threshold on validation with at most 10% wrong among the
  automatic answers. It is useful only if it answers at least 50% of the issues.
- **Limits:** no paid model call, at most 8 GB of peak memory, p95 at most 5 seconds per issue.
- **For E3:** an adapter counts as an improvement only if it beats its own base model on the sealed test by at
  least 5 points of accuracy, with a paired 95% interval above zero.

## Result on validation (2026-12-22)

120 issues, 30 per type. Always answering one type gets 25%.

| | Qwen3-1.7B | Qwen3-4B | Kev-0.8B |
| --- | --- | --- | --- |
| Kind | generative, 4-bit | generative, 4-bit | decision model, bf16 |
| Right | 42 (35%, 27–44%) | **74 (62%, 53–70%)** | 57 (48%, 39–56%) |
| Macro F1 | 0.29 | 0.60 | 0.49 |
| Recall: bug, feature, docs, other | 33, 13, 3, 90% | 97, 70, 50, 30% | 70, 40, 40, 40% |
| Precision: bug, feature, docs, other | 67, 80, 100, 27% | 49, 64, 88, 82% | 52, 63, 80, 26% |
| Valid answers | 120 | 120 | 120 |
| Latency p50, p95 | 1.1 s, 1.7 s | 1.6 s, 2.9 s | 0.09 s, 0.27 s |
| Tokens per issue, retries included | 1,800 | 1,203 | 540 |
| Peak memory of its server | 7.9 GB, both Qwen models in one server | | 4.0 GB |
| Model cost | $0 | $0 | $0 |

**None of them is ready to label issues unattended.** Qwen3-4B is the baseline E3 has to beat. On the same
issues it is 14 points more accurate than Kev (paired 95% interval 4 to 24).

**Kev cannot use its confidence to skip the hard ones here.** Its probabilities are honest: average confidence
differs from accuracy by 2 points (ECE 0.023 over 5 bins, Brier 0.640). They are also low, and its surest
answers are barely better than the rest. The surest 60 are wrong 45% of the time, against 52% for all 120.
Keeping the error at 10% leaves 2 issues out of 120, far from the 50% the rule asks for. Of the 30 bugs, 2 are
answered and 28 deferred.

**The `other` labels need a person before E3.** Both Qwen3-4B and Kev give the same different type to 12 of
the 30 `other` issues, 5 as features and 7 as bugs. Some titles say "feature request" outright. Maintainers use `question` for how an
issue was handled as well as for what it is. An adapter trained on these labels would learn that habit.

## Limits of this result

- These are validation numbers from one run per model. The test split has not been evaluated.
- Labels are the maintainers', copied without a second review, and may have been set after discussion.
- The text is what GitHub returned in December 2026 and may include later edits. Issue forms can hint at the type.
- Repositories differ between splits. Ruff supplies 28 of the 30 `docs` issues in test and 13 in validation.
- Each generative request holds the issue text twice, because an `http` step records the raw body and the
  parsed JSON. Kev reads it once and gets the same type definitions as one multiple-choice question.
- Public issues may be in any of the models' pretraining data. Kev's published developer-tooling training file
  (`devtools-v1`) has no issue classification task and none of the sampled titles.

## What was used

| | |
| --- | --- |
| Dataset | `issue-triage@v1`, digest `ac0617fc98e358a5712a945da92ff496a9bc27e1177febcc1ca422331339ee73` |
| AI step | `classify-issue@1.0.0` |
| Generative models | `mlx-community/Qwen3-1.7B-4bit` at `3b1b1768f8f8`, `mlx-community/Qwen3-4B-4bit` at `4dcb3d101c2a`, mlx-lm 0.32.2 |
| Decision model | `jaredpalmer/kev-0.8b@v1.0` at `bf75a6a8848e`, base `Qwen/Qwen3.5-0.8B-Base` at `dc7cdfe2ee41`, [Kev](https://github.com/jaredpalmer/kev) commit `c81e69a`, MLX, states over 65,536 tokens refused (none was) |
| Machine | Apple M5, 16 GB, macOS 27.2.1 |

[issues.csv](issues.csv) has the links, labels and splits. [validation.csv](validation.csv) has every answer and
Kev's probabilities. The issue texts stay out of this repository.

## Run it again

Start a [local model server](../../../docs/local-models.md) on port 8080 with the provider ID `local-mlx`. From
the repository root:

```sh
X=examples/issue-triage/experiment
# One run per issue, oldest first: freezing assigns the splits in this order.
tail -n +2 $X/issues.csv | cut -d, -f1 | while read -r url; do
  wee run examples/issue-triage/workflow.yaml -i issueUrl="$url" --workspace .workflow/triage \
    --model local-mlx:mlx-community/Qwen3-1.7B-4bit </dev/null
done
python3 $X/measure.py label --wee wee --workspace .workflow/triage
wee dataset freeze issue-triage --validation 0.25 --test 0.25 --workspace .workflow/triage
wee eval classify-issue@1.0.0 --dataset issue-triage@v1 --split validation --agree type --workspace .workflow/triage \
  --candidate local-mlx:mlx-community/Qwen3-1.7B-4bit --candidate local-mlx:mlx-community/Qwen3-4B-4bit
# In a Kev checkout: python -m kev.serve --run jaredpalmer/kev-0.8b@v1.0 --port 8009
python3 $X/measure.py kev --workspace .workflow/triage --out kev.json
python3 $X/measure.py score --workspace .workflow/triage --report REPORT_ID --kev kev.json
```

GitHub allows 60 requests an hour without credentials, so set `GITHUB_AUTH_HEADER` or spread the runs. The
recorded result read the captured issues from a local server for this reason. The digest covers run
IDs and times, so a new dataset gets a different one. [sample.py](sample.py) shows how the issues were drawn.
