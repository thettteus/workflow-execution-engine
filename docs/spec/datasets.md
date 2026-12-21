# Spec — Reviewed Datasets & Lineage

**Prefix:** `REQ-DATA` · **Status:** DELIVERED (E1, owner-approved 2026-12-20) · **Principles:** PRIN-01, PRIN-03, PRIN-09, PRIN-10 ·
**Decisions:** [ADR 0023](../adr/0023-local-dataset-storage.md) · **Implementation:** `core/eval/`
(datasets live beside evaluation, which reuses them), `cli/cmd/dataset.go`, `core/server`, `ui/src`

A routing export (REQ-ROUTE-08) lists every recorded invocation of a Worker. A **dataset** is the reviewed
subset of those invocations that a person trusts enough to train or evaluate on. It works in three stages:

1. **Examples**: every successful recorded invocation of the dataset's Worker is a candidate example.
   Identical inputs collapse into one example.
2. **Review**: a person approves, rejects, or corrects each example. History is never rewritten.
3. **Version**: freezing writes an immutable manifest that assigns every approved example to train,
   validation, or test without leaking later information into earlier splits.

The same frozen version feeds training export and evaluation, so a held-out result names the exact data it
was measured on.

## Identity and storage

### REQ-DATA-01 — Workspace-owned dataset
A dataset shall have a slug id (`[a-z0-9][a-z0-9-]*`) and be bound to exactly one Worker ref
(`name@version`) and an optional group input name. Its state shall live under `<workspace>/datasets/<id>/`
(ADR 0023). Creating a dataset whose id already exists shall fail. No dataset operation shall modify an
execution, event log, artifact, evaluation report, or definition.
- **Rationale:** PRIN-01. The record of what happened stays the source of truth. A dataset only
  references it.
- **Delivered by:** E1. **Verified by:** `eval.TestDatasetIdentity`, `eval.TestDatasetRejectsInvalidStoredIdentity`, `eval.TestDatasetFilesystemErrors`; `dataset.json` conforms to `schemas/dataset.schema.json`.

## Examples

### REQ-DATA-02 — Candidate examples from recorded executions
When a dataset's examples are listed, the engine shall derive one candidate per successfully finished
invocation of the dataset's Worker in the workspace. Each candidate shall carry: example id, execution id,
node, Worker ref, provider and model, input artifact hashes, output artifact hash, execution start time
(the first event's timestamp), and group key. The example id shall be the canonical SHA-256 of the Worker
ref, the run's pinned Worker definition (without its description), and the sorted input artifact hashes.
Input artifact hashes refer to upstream inputs, independently of which subset the context policy admits.
The group key shall be the run's value for the dataset's group input, or the execution id when no group
input is set or its value is absent or empty. If a finished invocation's source artifacts cannot be
reconstructed, listing examples shall fail with its execution id, node, and reason rather than silently
omitting it.
- **Rationale:** content addressing (ADR 0004) makes an example's identity independent of which run
  produced it. The group key lets examples about the same subject, such as one change reviewed in several
  runs, be kept together.
- **Delivered by:** E1. **Verified by:** `eval.TestDatasetExamplesDeduplicateRepeatedInputs`, `eval.TestDatasetExamplesGroupByWorkflowInput`, `eval.TestDatasetExamplesSeparateEditedDefinitions`, `eval.TestDatasetExamplesSelectionAndTies`, `eval.TestDatasetExamplesReportMissingSource`.

### REQ-DATA-03 — Deterministic deduplication
Candidates sharing an example id shall collapse into one example, represented by the candidate from the
earliest execution (ties broken by lexical execution id). The others shall be reported as duplicates of
that example and never appear as separate examples.
- **Rationale:** a repeated input counted twice inflates the training signal and can put the same input in
  train and test.
- **Delivered by:** E1. **Verified by:** `eval.TestDatasetExamplesDeduplicateRepeatedInputs`, `eval.TestDatasetExamplesSelectionAndTies`.

## Review

### REQ-DATA-04 — Human review without rewriting history
A reviewer shall be able to approve, reject, or correct an example. Rejecting or correcting requires a
non-blank reason. A correction supplies a replacement output, which shall be validated against the
Contract of the dataset's pinned Worker and
stored as a new artifact. Each review shall be appended to the dataset's review log with the example id,
decision, reason, corrected-output hash when correcting, and timestamp. The latest review of an example
shall be its effective review, and earlier reviews shall remain readable.

If a correction fails the Contract, or the example id is not a current example of the dataset, then the
engine shall reject the review and append nothing.
An invalid or incomplete persisted review log shall cause reads and further reviews to fail without
rewriting the log.
- **Rationale:** PRIN-01 and PRIN-09. A corrected label is new evidence beside the original output,
  never an edit of it. Requiring the Contract keeps corrections usable by the same Worker.
- **Delivered by:** E1. **Verified by:** `eval.TestReviewAppendsWithoutRewriting`, `eval.TestDatasetCorrectionUsesPinnedContract`, `eval.TestDatasetReviewRejectsCorruptHistory`, `eval.TestDatasetFilesystemErrors`; review lines conform to `schemas/dataset-review.schema.json`.

## Versions

### REQ-DATA-05 — Temporal split by group
When a dataset version is frozen with validation and test ratios, the engine shall include only examples
whose effective review is approve or correct, and shall assign every group wholly to one split. Groups
shall be ordered by the earliest execution start time among their included examples (ties broken by group key). The newest
⌈test ratio × groups⌉ shall form test, the next newest ⌈validation ratio × groups⌉ shall form validation,
and the remainder shall form train. A zero ratio yields an empty split.

If a split with a positive ratio, or train, would be empty, then the engine shall refuse to freeze and say
how many approved groups exist.
Ratios shall be finite and non-negative, with validation plus test less than one. Rows shall be ordered
by the group order above, then by execution start time, execution id, and node within each group.
Split counts shall use each ratio's shortest round-trip decimal representation and exact ceiling:
7% of 100 groups is 7, a positive ratio always reserves at least one group, and a share genuinely above
an integer rounds up without subtracting a fixed tolerance.
- **Rationale:** whole-group assignment prevents the same subject from appearing on both sides. Temporal
  order prevents a model trained on later discussions from being tested on earlier ones. Ceiling rounding
  keeps a requested holdout from silently disappearing on small datasets.
- **Delivered by:** E1. **Verified by:** `eval.TestDatasetFreezeTemporalGroups`, `eval.TestDatasetFreezeRatios`.

### REQ-DATA-06 — Immutable version manifest
Freezing shall write `versions/v<N>.json`, where N is one more than the highest existing version, and
shall never overwrite an existing file. The manifest shall contain: schema version, dataset id, version
number, Worker ref, group input, ratios, creation time, and one row per included example. Each row holds
the example id, execution id, node, group key, split, provider and model, input hashes, original output
hash, effective output hash (the corrected one when corrected), and review decision. The manifest shall
also contain the duplicates it collapsed and counts of rejected and unreviewed examples it excluded. Its
digest shall be the canonical SHA-256 of the manifest with the `digest`, `createdAt`, and `version` fields omitted.
Duplicate provenance shall include collapsed invocations of excluded examples as well as included ones;
exclusion counts shall count distinct examples, not repeated invocations.

If a manifest's recomputed digest does not match its recorded digest, then the engine shall refuse to
use it.
- **Rationale:** PRIN-09. A version is a fixed point that evaluation and training can both cite. The
  digest is independent of its creation timestamp and JSON object-key order. Leaving out the timestamp and
  version number means freezing the same reviews twice gives the same identity; the engine still checks
  that a manifest's version matches its filename.
- **Delivered by:** E1. **Verified by:** `eval.TestDatasetFreezeTemporalGroups`, `eval.TestDatasetVersionsAreImmutable`, `eval.TestDatasetManifestIntegrity`, `eval.TestDatasetVersionAllocation`; manifests conform to `schemas/dataset-version.schema.json`.

## Reuse

### REQ-DATA-07 — Training JSONL from a frozen version
Given a dataset version and a split, the engine shall write one JSONL row per manifest row in that split,
in manifest order. Each row carries the dataset id, version, digest, example id, split, Worker ref,
provider and model, trace (execution id and node), input content, effective output content, and review
decision. Content shall be read from the artifact store and verified against the manifest hashes.

If an artifact is missing or its hash does not match, then the engine shall fail without leaving a partial
output file.
- **Rationale:** training needs content, so this export includes it by design. The caller chose a
  reviewed version, unlike REQ-ROUTE-08's hashes-only default. Hash verification ties every training row
  to its recorded source.
- **Delivered by:** E1. **Verified by:** `eval.TestDatasetExportVersion`, `eval.TestDatasetExportRefusesNonTextContent`.

### REQ-DATA-08 — Evaluation on a frozen split
When an evaluation names a dataset version and split, the evaluator shall restrict its cases to that split's
examples and record the dataset id, version, digest, and split in the report. Each case's reference output shall be
its effective output: the corrected one when a reviewer corrected it. The labeled report export
(REQ-ROUTE-14) shall then fill its dataset block from the manifest: id, digest, split counts, and the test
split marked frozen.
- **Rationale:** a held-out claim is only honest when the data it was measured on is named and was fixed
  before the measurement.
- **Delivered by:** E1. **Verified by:** `eval.TestEvaluateFrozenSplit`, `cmd.TestDatasetReviewFreezeExportFromTheTerminal`.

## Surfaces

### REQ-DATA-09 — CLI surface
The `wee dataset` command shall offer `create`, `examples`, `review`, `freeze`, and `versions`.
`wee dataset export` shall keep its REQ-ROUTE-08 behavior for a Worker ref and write REQ-DATA-07 rows when
given `--dataset <id>@v<N> --split <split>`. `wee eval` shall accept `--dataset <id>@v<N> --split <split>`.
Each is a thin caller of `core/eval`.
- **Delivered by:** E1. **Verified by:** `cmd.TestDatasetReviewFreezeExportFromTheTerminal`, `cmd.TestDatasetExportFromTheTerminal`.

### REQ-DATA-10 — Workspace API and Dataset view
`wee serve` shall expose the dataset operations over its workspace HTTP API. The UI Dataset view shall show
each example's input, output, model, source run, duplicates, and effective review in readable form
without raw JSON by default. It shall let the user approve, reject, or correct an example, freeze a
version, and open a version's manifest with links back to the source runs.
- **Rationale:** PRIN-04. Review is a human task and needs a human-readable surface.
- **Delivered by:** E1. **Verified by:** `server.TestDatasetFromTheWorkspace`, `ui/src/components/DatasetView.test.tsx`.
