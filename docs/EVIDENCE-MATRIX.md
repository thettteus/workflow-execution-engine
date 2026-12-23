# WEE — Public Learning and Evidence Matrix

**Updated:** 2026-12-21

**Companion to:** [PRODUCT-PLAN.md](PRODUCT-PLAN.md)

This matrix prevents AI engineering concepts from becoming slogans. Each row requires a demonstrable feature, an experiment, verifiable evidence, a success criterion, a limitation, and an explanation the owner can defend. “Planned” does not mean implemented.

| Concept | Product feature | Experiment | Required evidence | Success | Limitations/nuances | Owner must explain |
| --- | --- | --- | --- | --- | --- | --- |
| Supervised fine-tuning | Training job with versioned dataset | Issue Triage baseline vs adapter | config, dataset hash, logs, loss, adapter identity, holdout | reproducible training and independent evaluation | improvement may be null or regressive | when specialization helps and how to prevent leakage |
| LoRA | Low-rank adapter configuration | same base model with/without LoRA | rank/alpha/target modules, size, time, memory | reproducible and comparable adapter | quality depends on data and capacity | why the adapter is not a complete new model |
| QLoRA | Training with quantized base | bounded LoRA/QLoRA comparison | quantization, memory, compute, quality | fits target hardware without exceeding quality limit | quantization affects quality and compatibility | memory, quality, and throughput trade-offs |
| Quantization | Registered model configuration | same task at different precisions | revision, dtype/quantization, latency, memory | comparable measurement, not just “faster” | hardware/backend matters | local compute cost is not zero |
| Dataset curation | Dataset Studio | review Issue Triage outputs | approve/reject/correction, provenance, hashes | every example has clear origin and state | historical labels may be wrong | collected data differs from a trusted label |
| Data labeling | Versioned human correction | correct model disagreements | annotator, timestamp, version, rationale where needed | corrections do not alter original execution | annotator bias and consistency | ground truth is a protocol/decision, not an automatic fact |
| Evaluation | `core/eval` + report | Qwen 1.7B/3B/frontier on same holdout | cases, metrics, intervals, costs, failures | reproducible capped comparison | agreement is not correctness | reference and gold label answer different questions |
| Experiment tracking | Persisted reports/jobs | repeat experiment with same configs | hypothesis, dataset/model/config IDs, report | another operator can reconstruct result | small data does not generalize | what changed between two runs |
| Model serving | Local endpoint and model identity | run post-training adapter | endpoint, health, startup, model/adapter hash | run uses an identifiable configuration | serving and orchestration have different boundaries | serving is not promotion |
| Model selection | Recommendation proposal | choose candidate by thresholds | scorecards, intervals, cost, latency, proposal | explainable recommendation that does not mutate Worker | small samples can exclude candidates | cheapest qualified is not “best universal model” |
| Model routing | Cascade/fallback | structural error, unavailability, disagreement | distinct events and decision | each signal produces declared behavior | learned routing waits for data | Contract, availability, and correctness are distinct signals |
| Confidence calibration | Future abstention | compare declared confidence with correctness | reliability/coverage or calibration evidence | call confidence calibrated only when measured | model text is not a probability | abstention may beat forced classification |
| Inference engineering | limits/cache/parallel/local serving | measure cold start, latency, tokens | phase duration, memory, cache, throughput | optimization resolves measured bottleneck | local benchmark does not transfer automatically | cost, latency, and quality are separate dimensions |
| Observability | event log, replay, artifact viewers | audit an execution and evaluation | events, hashes, outputs, context/model metadata | answer what/why/how much without default raw JSON | inferred explanations must be labeled | recorded fact vs causal hypothesis |
| DPO (future) | Preference dataset | only after demonstrated need | paired preferences, policy/base identity | adoption decision is based on a real case | not required for initial Issue Triage | when preference optimization beats SFT |

## Cross-cutting evidence criteria

Every demonstration must declare:

- hypothesis;
- population and data origin;
- input available at prediction time;
- labels and who reviewed them;
- split and leakage prevention;
- model/provider/revision;
- adapter/quantization;
- generation parameters;
- cost and cap;
- metrics and intervals;
- failure cases;
- limitations;
- command or flow for reproduction.

## Recommended experiment order

Follow the [Issue Triage protocol](PRODUCT-PLAN.md#151-first-complete-experiment). The delivered
M2.14 comparison used Qwen3 1.7B and 4B against GPT-4.1 on 19 PRs. It provides no issue labels.
For E3, compare the same quantized base with and without the adapter. Record training time,
peak memory, storage and inference costs separately. Self-reported confidence is uncalibrated.

## Minimum Issue Triage metrics

- accuracy;
- macro F1;
- precision by class;
- recall by class;
- confusion matrix;
- Contract pass rate;
- mean latency and distribution when sample size allows;
- input/output tokens;
- cost per case and total;
- abstention/coverage when abstention exists;
- sample size and uncertainty interval.

Agreement with a frontier model must appear separately and must never replace these metrics when reviewed labels exist.


## Decision model scorecard

For [REQ-OPT-09](spec/optimization.md#req-opt-09--offline-decision-model-baseline), retain one row
per issue and candidate, including failed attempts. Report the minimum metrics above plus the following.

| Measure | Calculation |
|---|---|
| Coverage | Automatically classified / all submitted. Failures and deferrals stay in the denominator. |
| Selective error | Wrong automatic classifications / all automatic classifications. Show counts and uncertainty at each threshold. |
| Missed bugs | Split reviewed bugs into correct, misclassified, deferred and failed. |
| Calibration | For complete class probability vectors, report mean summed squared error against one-hot labels (multiclass Brier) and top-label ECE with fixed bins, counts and bin edges. |
| Operations | p50/p95 latency, peak memory, cost per correct automatic classification and total cost including review and retries. Separate measured costs from assumptions. |

Record undefined ratios as unavailable. Report probability metrics only on supported outputs with
their sample counts. Never substitute generated confidence text. Compare candidates at matched
coverage where possible and include a majority-class baseline derived from training data.
Label threshold selection results as validation estimates. A held-out error above budget or
insufficient evidence to bound it leaves automation unproven.

## Workflow experiments

Use the [paired comparison protocol](PRODUCT-PLAN.md#155-comparing-workflows) and
[REQ-EXP-01..07](spec/workflow-experiments.md). These are future acceptance checks.

| Milestone | Comparison | Evidence to retain |
| --- | --- | --- |
| E6 | One reviewer vs two on identical cases | Change one correct and one incorrect verdict in opposite directions. Both changes must be visible at equal aggregate accuracy. Reject mismatched versions of the checks. |
| E7 | Sequential vs bounded parallel processing | Trace empty, oversized and interrupted lists. Verify per-item identity, stable output order, maximum concurrency and total spend across restart. |
| E8 | Original permitted input vs selected artifacts vs summary | Include a decisive constraint and a previously rejected approach. Record omissions, repeated calls, summary cost and total tokens per successful case. Test denied inputs and summary failure. |
| E9 | Two separate patches vs their combination | Exercise concurrent row processing and shared scratch-buffer reuse in separate branches. Run the same Go race test on the base, each branch and the merge. Retain revisions, diagnostics and cleanup evidence. |
| E10 | Original failure vs proposed correction | Reproduce with the same fixture, retest after removing the fix and record approvals, attempts and cost. Verify that a flaky pass alone cannot certify repair. |
| E11 | Existing workflow vs a proposed revision | Use development traces to propose one change, such as omitting a planning step. Compare on fresh cases, include proposal cost and verify the active version stays unchanged. |
