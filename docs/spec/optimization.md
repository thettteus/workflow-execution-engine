# Spec — Issue Triage and Model Optimization

**Prefix:** `REQ-OPT` · **Status:** DRAFT · **Principles:** PRIN-01, PRIN-05, PRIN-10

These are planned acceptance criteria. [E1](datasets.md) supplies reviewed data. The [product plan](../PRODUCT-PLAN.md) records open decisions and experiment gates.

### REQ-OPT-01 — Reference Worker
When given a public GitHub issue, the read-only workflow shall classify its opening title and body under a bounded contract, retain source and trace IDs, and support independent review with E1. It shall exclude labels, subsequent discussion and resolution from model inputs.
- **Rationale:** The SDK fixture and the M2.14 PR proof cannot establish issue classification quality.
- **Delivered by:** M2.17. **Verified by:** `examples.TestIssueTriageNeverSeesTheAnswer`,
  `http.TestResponseFieldsKeepsOnlyWhatIsNamed`, and the 480 recorded runs behind the
  [baseline](../../examples/issue-triage/experiment/README.md).

### REQ-OPT-02 — Frozen baseline
Before training, the experiment shall record a reviewed E1 version and digest, check related issues across splits, establish untuned validation metrics and fix acceptance thresholds, resource caps and the test protocol.
- **Rationale:** Reserve independent test cases for the final comparison.
- **Partly delivered by:** M2.17. The [baseline](../../examples/issue-triage/experiment/README.md) records the
  dataset digest, date splits, validation metrics, thresholds and caps. Remaining: its labels are maintainers'
  labels copied as reviews. E3 starts by having a person review the `other` class.

### REQ-OPT-03 — Quantized experiment
When data and hardware gates pass and the training boundary is approved, the experiment shall train a low-rank adapter on the train split of a small quantized base using MLX-LM or a justified alternative, tune only on validation and record revisions, seed, parameters, commands, hardware, logs, resource usage and adapter digest.
- **Rationale:** A reproducible QLoRA trial needs no training studio.
- **Delivered by:** E3. **Verified by:** _pending_.

### REQ-OPT-04 — Independent comparison
When configurations are fixed, the experiment shall compare base and adapter on the same untouched test cases under identical inference settings, reporting independent label metrics, uncertainty, failures, latency, cost, memory and compute. It shall disclose negative or inconclusive results and separate training expense from inference.
- **Rationale:** Use the [evidence matrix](../EVIDENCE-MATRIX.md) and retain both reports.
- **Delivered by:** E3. **Verified by:** _pending_.

### REQ-OPT-05 — Serving and change control
When a viable adapter is served, WEE shall verify its health and pin base revision, quantization, adapter digest, parameters and dataset lineage in run records and cache identity. Promotion shall require explicit approval and record the prior version for audited rollback.
- **Rationale:** A changed adapter must never inherit stale cached outputs.
- **Delivered by:** E4. **Verified by:** _pending_.

### REQ-OPT-06 — Measured routing
When comparing routing policies, WEE shall report quality against independent labels, coverage, cost, latency and failures by Worker, dataset version and model. It shall distinguish agreement from correctness and never treat self-reported confidence as calibrated probability.
- **Rationale:** A structural cascade cannot measure semantic accuracy.
- **Delivered by:** E2. **Verified by:** _pending_.

### REQ-OPT-07 — Bounded fallback
When an approved policy triggers fallback, the runtime shall record the reason, distinguish availability from contract failure, enforce remaining limits and support rollback to the previous policy. Recommendations alone shall never change a Worker.
- **Rationale:** Preserve [cascade semantics](routing.md) and make policy changes explicit.
- **Delivered by:** E2. **Verified by:** _pending_.

### REQ-OPT-08 — Custom nodes
When registering a local custom node, WEE shall require versioned identity, schemas, permissions, mutation semantics, tests and documentation and expose only compatible nodes to clients.
- **Rationale:** Extend existing registries only where external use demonstrates a gap.
- **Delivered by:** E5. **Verified by:** _pending_.

### REQ-OPT-09 — Offline decision model baseline
When the reviewed triage validation split is frozen, the experiment shall evaluate a pinned pretrained
decision model (first candidate [Kev-0.8B](https://github.com/jaredpalmer/kev)) and the untuned generative
baseline on the same opening texts and classes against independent labels. It shall retain per-case
predictions, available probabilities, failures and resource measurements, report coverage and error
under a documented abstention rule, and keep the test split sealed. If a resource or compatibility
limit prevents evaluation, record the limit and reproduction details without claiming a result.
- **Rationale:** Measure whether a fixed choice can handle enough cases to justify further work.
- **Delivered by:** M2.17. **Verified by:** the [scorecard](../../examples/issue-triage/experiment/README.md)
  and its per-issue [answers](../../examples/issue-triage/experiment/validation.csv).

### REQ-OPT-10 — Comparative evaluation report
When a routing policy is evaluated on a frozen dataset version, WEE shall divide the held-out cases by
group into a selection fold and a report fold and choose every threshold and policy parameter on the
selection fold alone. On the report fold it shall show the always-fallback baseline, the per-case best
candidate as an upper bound, the cost-quality frontier and the quality drop against the fallback with a
95% interval. The report shall flag a fold too small to support its interval.
- **Rationale:** A policy's value is the share of the gap it closes between always paying for the fallback
  and the best achievable choice. Thresholds chosen on the reported cases overstate it.
- **Delivered by:** E2. **Verified by:** _pending_.

### REQ-OPT-11 — Escalation on a declared check, with an escalation ledger
Where a Worker's cascade declares a deterministic check that the workflow already authorizes, when the check
fails on a tier's output the runtime shall escalate to the next tier as it does for a contract violation.
For every escalation the run shall record the trigger (contract or check), the tier, the spend of the
failed attempt and whether the escalated attempt passed. Evaluation reports shall total escalation spend
and the outcomes that escalations changed. Without a declared check, REQ-ROUTE-02 applies unchanged.
- **Rationale:** A failing check is a cheap, observed escalation signal. Any predicted routing policy must
  beat it after its own cost is counted.
- **Before implementation:** amend [ADR 0018](../adr/0018-model-cascade.md), which escalates on contract
  violation only.
- **Delivered by:** E2. **Verified by:** _pending_.
