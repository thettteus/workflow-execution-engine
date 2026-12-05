# ADR 0019: Request changes at an approval checkpoint

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

[ADR 0016](0016-safe-mutation-approval-checkpoints.md) pauses an execution before every mutating tool
operation and lets a person approve or reject it. That is a yes-or-no gate. When `pr-review-autofix` proposes
a fix that is almost right, the reviewer can only reject it, which fails the path and wastes the review work,
or approve a change they would have adjusted. The owner asked for a third decision: request adjustments, with
every decision kept in the run's history.

The adjustment has to reach the step that wrote the proposal, not the tool that applies it. In
`pr-review-autofix`, `apply-fix` writes what the `fixer` Worker produced, but `apply-fix` also depends on
`verify-fix` and, through `checkout-branch`, on `push-plan`. The producer cannot always be inferred from the
graph.

## Decision

1. **New event `ApprovalChangesRequested`.** Its payload carries `checkpointId`, `tool`, `revise` (the node
   that re-runs), `round` (1-based, per revision target), `feedback` (the reviewer's text, at most 4,000
   characters), and `feedbackHash`. `ApprovalRejected` gains an optional `reason` (at most 1,000 characters).
   Both are additive. The catalog grows by one event type.
2. **Revision target.** A node may declare `revise: <node id>`, naming the Worker node that re-runs when a
   reviewer requests changes at that node's checkpoint. Validation requires the named node to be a Worker node
   upstream of the declaring node. Without the field, the target is the node's only direct upstream Worker
   node. With no such Worker, or several, the checkpoint offers only approve and reject.
3. **Resume from the target.** The control plane records the request and resumes the execution from the
   revision target, so the target and its downstream nodes re-run and every other finished node is reused
   from the record. The target Worker receives two extra context items that its context policy always
   admits: its previous output and the feedback of every round for that target, oldest first, labelled as
   reviewer feedback. Their hashes enter the node's cache key, so a revision never returns the cached output
   from before the feedback.
4. **A new checkpoint.** The downstream re-run reaches the gated node again. A changed proposal has a new
   checkpoint id, because the id derives from the resolved tool input. An unchanged proposal keeps its id and
   is requested again for the next round. Either way the person decides again.
5. **Bounded rounds.** One execution accepts at most three change requests per revision target. After that
   the control plane refuses further requests and only approve and reject remain. Every round needs a person,
   so this is not an autonomous loop.
6. **Spend and replay.** Re-run model calls are recorded and charged like any other call, against the same
   execution budget. The feedback lives in the log, so audit shows every round and replay reads the recorded
   decisions.

## Alternatives considered

- **Re-run the whole execution with the feedback as an input.** Rejected by the owner: it repeats and pays
  again for every review step, and the feedback would not be tied to the checkpoint it answers.
- **A separate human-input tool node.** Rejected: workflows would have to model review explicitly, while the
  approval checkpoint is already where a person looks at the proposed change.
- **Infer the producer without a declaration.** Rejected as the only rule: the flagship template's write step
  depends on three Workers.

## Consequences

- The event catalog changes (REQ-EVENT-01) and the workflow schema gains an optional node field, a narrow
  exception to the M1.6 domain freeze, as in [ADR 0017](0017-worker-description-field.md) and
  [ADR 0018](0018-model-cascade.md).
- Templates that want revisable checkpoints declare `revise`. `pr-review-autofix` declares `revise: fixer` on
  its write steps and takes a new version.
- Approving and rejecting from the CLI remain on the control plane only; a CLI command is backlog.
