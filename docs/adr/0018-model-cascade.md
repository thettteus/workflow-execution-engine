# ADR 0018: Model cascade on the Worker, recorded as `ModelEscalated`

- **Status:** Accepted
- **Date:** 2026-12-03 (accepted 2026-12-04)

## Context

Workers pin one model (`Worker.model`). The flagship `pr-review-autofix` already splits by cost and risk —
`gpt-4o-mini` for narrow review steps, `gpt-4.1` (~13× the price) for writing and judging a full corrected
file — but that split is static and guessed. M2.14 ([spec](../spec/routing.md)) makes it measurable. Its
runtime half is **cascading**: try a cheaper tier first, escalate only when the output fails.

Three forces shape where cascading lives:

1. **What counts as failure.** Self-reported confidence is not calibrated; a downstream verifier is another
   graph node, and escalating from it would put a cycle in the graph. The Contract is already a
   deterministic gate on every Worker output and already drives bounded retry-with-feedback
   (REQ-CONTRACT-02).
2. **The M1.6 domain freeze.** Adding a field to `domain.ModelConfig` reopens it. ADR 0008 and ADR 0017 set
   the precedent for narrow, disclosed exceptions.
3. **The closed event catalog (REQ-EVENT-01).** If an escalation is only visible as a `Retry`, the log cannot
   say which model produced an artifact.
4. **The duration budget is checked only between nodes.** Today `maxDurationMs` is enforced when a node
   completes, no deadline reaches the model call, and a resume restarts the clock. A cascade multiplies
   attempts inside one node, so each tier could finish within its provider timeout while the node overruns
   the execution's deadline.

Options considered: (a) cascade as graph structure — a node per tier plus conditional edges (expressible
today, but triples the nodes per Worker and hides that the tiers are one role); (b) a cascade list on the
Worker's model, driven by the existing contract retry loop; (c) an external router choosing per call (the
learned-routing endgame, REQ-ROUTE-11 — needs data this project does not have yet).

## Decision

We will add an optional `cascade` list of `{provider, model, params}` tiers to `domain.ModelConfig`,
`schemas/worker.schema.json`, and the Go SDK. Each contract-violation retry advances one tier (staying on the
last once exhausted); transient errors retry on the same tier; validation rejects a cascade longer than
`contract.maxRetries`. We will extend the v1 event catalog with `ModelEscalated` and add `provider`/`model`
to the `WorkerFinished` and `Failure` payloads. The execution's duration limit becomes one allowance that
every attempt and tier draws from (REQ-BUDGET-04): checked before each attempt, passed to the model call as
a deadline, recorded as `remainingDurationMs` on `Retry`/`ModelEscalated`, reported on exhaustion as
`BudgetExceeded` (`dimension: "duration"`) rather than a transient provider timeout, and carried across
approval pauses by seeding from earlier segments' active time, with paused time excluded by declared policy.

## Consequences

- **Easier:** cheaper-first execution with a verifiable escalation trigger and no graph changes; the
  existing retry accounting (`WithSpend`) already bills every rejected tier; the cascade is part of the
  Worker hash, so cache keys and versioning need nothing new.
- **Harder:** the executor needs the contract-attempt index (today only the retry loop knows it); the UI
  timeline and the events schema must learn one more event; schema-drift and round-trip tests gain the field.
- **Limits:** escalation triggers only on Contract violation. A *valid but wrong* output is not caught by a
  cascade — that is what evaluation (REQ-ROUTE-04..07) and verifier nodes are for. Escalating on a
  verifier's verdict is left for a later decision because it needs a controlled cycle.
- This is a narrow, disclosed exception to the M1.6 domain freeze, mirroring ADR 0008/0017; it does not
  reopen the freeze generally.
