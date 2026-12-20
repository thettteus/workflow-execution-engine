# ADR 0023: Reviewed datasets live in the local workspace as files

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

E1 ([ROADMAP](../ROADMAP.md)) turns recorded Worker invocations
into examples a person reviews, corrects, and freezes into train/validation/test splits. That needs three
new kinds of persistent state: the dataset's identity, the human review history, and immutable version
manifests. Decision D-03 in [PRODUCT-PLAN.md](../PRODUCT-PLAN.md) asks where that state lives.

Options considered:

1. **Local files in the workspace**: one directory per dataset, an append-only review log, and
   write-once version manifests addressed by a canonical hash. Corrected outputs go to the existing
   artifact store.
2. **SQLite**: easier ad-hoc queries, but it adds a third-party dependency (PRIN-07), a second durability
   model beside the event log and artifact store, and a migration story.
3. **An external service**: contradicts local-first operation and the frozen hosted scope.

The workspace already persists executions (hash-chained event logs), artifacts (content-addressed), and
evaluation reports and annotations as plain files. Dataset sizes in this horizon are tens to low thousands
of examples, which a directory listing and a JSONL scan handle without an index.

## Decision

We will store datasets under `<workspace>/datasets/<id>/` as plain files:

- `dataset.json`: the dataset's identity (id, Worker ref, group input).
- `reviews.jsonl`: append-only review entries (approve, reject, correct). The latest entry per example
  is effective, and earlier entries stay as history.
- `versions/v<N>.json`: one write-once manifest per frozen version, carrying its own canonical SHA-256
  digest ([ADR 0004](0004-content-addressing.md)). An existing version file is never overwritten.

A corrected output is stored in the existing artifact store by hash. Dataset state only references
executions and artifacts. It never copies or modifies them.

## Consequences

- No new dependency and no second storage engine. Datasets are backed up, diffed, and inspected with the
  same tools as the rest of the workspace.
- History is preserved by construction: reviews are appended and versions are write-once. A tampered
  manifest is detected by recomputing its digest.
- Queries across many datasets or very large datasets are linear scans. If that becomes a measured
  bottleneck, revisit with a new ADR. This one is not re-litigated before then.
- Concurrent writers are only as safe as single-process local use. `wee serve` is the one writer in the
  UI flow, and the CLI appends with `O_APPEND`/`O_EXCL`. Multi-user access is out of scope.
