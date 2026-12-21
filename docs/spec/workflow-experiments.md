# Spec — Workflow experiments

**Prefix:** `REQ-EXP` · **Status:** DRAFT · **Principles:** PRIN-01..05, PRIN-09..10

These are future requirements. The [experiment protocol](../PRODUCT-PLAN.md#155-comparing-workflows)
extends evaluation from a single AI step to an entire workflow. Each candidate has its own frozen
definition. [Audit replay](replay.md) continues to inspect one recorded execution.

### REQ-EXP-01 — Versioned intent and independent checks
When a comparison is prepared, WEE shall pin the intended behavior, prohibited outcomes, reviewed
cases and acceptance checks separately from each candidate. If the checks change, WEE shall record
a new evaluation version and require both candidates to be scored against it.
- **Rationale:** A candidate cannot improve its score by weakening a test.
- **Delivered by:** E6. **Verified by:** _pending_.

### REQ-EXP-02 — Paired workflow comparison
When comparing workflows, WEE shall retain each case ID, input revision, candidate identity, outcome,
execution link, elapsed time, tokens and cost for every attempt. The report shall identify gains,
regressions, unchanged outcomes and incomplete cases, with failures, deferrals and budget stops
visible in the totals. It shall leave both definitions and the source runs unchanged.
- **Rationale:** A net improvement can conceal a regression on an important case.
- **Delivered by:** E6. **Verified by:** _pending_.

### REQ-EXP-03 — Bounded fan-out
When a declared step receives a list, the engine shall validate the item limit before dispatch,
run only the preauthorized step for each item within the concurrency limit and shared run budget,
and record the originating list, item index, attempts and outcome. Results shall retain input order.
Cancellation shall stop new dispatches. Resume shall preserve completed items and budget usage.
- **Rationale:** Vary the amount of work while keeping the graph, tools and authority fixed.
- **Delivered by:** E7. **Verified by:** _pending_.

### REQ-EXP-04 — Measurable context compaction
When compaction is selected, WEE shall derive a summary only from permitted artifacts, retain their
identities and the summary as separate records, and charge summarization and subsequent reads to
the run. A missing summary shall fail explicitly unless the workflow declares a permitted fallback.
- **Rationale:** The operator needs to trace omitted information and measure the total work saved.
- **Delivered by:** E8. **Verified by:** _pending_.

### REQ-EXP-05 — Isolated patch comparison
When evaluating competing patches, WEE shall use separate disposable worktrees at the same pinned
base, record each patch and test result, and leave the user's checkout untouched. When combining
patches, WEE shall require fresh checks on the combined revision before reporting success.
- **Rationale:** Independently passing changes can interact even after a conflict-free merge.
- **Delivered by:** E9. **Verified by:** _pending_.

### REQ-EXP-06 — Supervised repair
When a recorded failure triggers an authorized repair attempt, WEE shall preserve the failure,
show the proposed change, enforce approvals and attempt limits, and evaluate the original and
candidate against the same independent check. If the failure cannot be reproduced or the check
is inconclusive, WEE shall report that uncertainty and withhold a verified repair verdict.
- **Rationale:** A passing retry alone cannot establish that the proposed change fixed the problem.
- **Delivered by:** E10. **Verified by:** _pending_.

### REQ-EXP-07 — Offline workflow optimization experiment
When evaluating a proposed workflow revision, the experiment shall use development traces for
proposal generation, keep held-out cases and scoring rules outside the proposer’s control, and
compare locked versions under identical limits. The report shall include the cost of generating
the proposal and leave the decision to adopt it to the operator.
- **Rationale:** Measure the value of changing the workflow while retaining human change control.
- **Delivered by:** E11 (research only). **Verified by:** _pending_.
