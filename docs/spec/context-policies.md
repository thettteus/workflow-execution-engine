# Spec — Context Policies

**Prefix:** `REQ-CTXPOL` · **Status:** STABLE (delivery M1.4; REQ-CTXPOL-04 M2.26; REQ-CTXPOL-05 M2.27) · **Principles:** PRIN-05 (core), PRIN-01,
PRIN-02 · **Implementation:** `core/domain/context_policy.go`, `core/policy/` (M1.4)

One of the two strongest differentiators. Each Worker declares exactly what context it may see: parent
output only, specific artifacts, diff only, summary only, full history. The resolver produces that slice —
nothing more — and logs what was actually included. This is the token-economy principle made mechanical:
a reviewer that reads only the diff cannot be bloated by a sibling's output, and cannot be biased by it
either.

Workspace persistence is artifact-based and minimal, with no database;
"what a Worker knows" is always expressible as "which artifacts its policy admits".

### REQ-CTXPOL-01 — Policy-resolved context slice
When dispatching a node, the engine shall resolve the Worker's declared context policy against the current
execution state and provide the Worker **exactly** the resulting slice of upstream artifacts/history — no
implicit additions.
- **Rationale:** PRIN-05 (minimal context is enforced, not hoped for).
- **Delivered by:** M1.4. **Verified by:** `contract.TestCompiledContextIsDiffOnly` (compiled context has the
  diff artifact, not the sibling Planning output); `policy` resolver unit tests.

### REQ-CTXPOL-02 — Minimal by default
If a node declares no context policy, then the engine shall default to the **smallest** slice that
satisfies its contract inputs (parent output only) — never "full history". Widening context is an explicit,
declared act.
- **Rationale:** PRIN-05 — a senior engineer doesn't paste the repo into a review; defaults encode that.
- **Delivered by:** M1.4. **Verified by:** `policy.TestResolveDefaultIsParentOnly`, `TestResolveNoneAdmitsNothing`.

### REQ-CTXPOL-03 — Resolved context is auditable
When a context slice is resolved, the engine shall record what was actually included (artifact hashes, not
copies) so any execution can later answer "what did this Worker see?" exactly — via events/Inspector.
- **Rationale:** PRIN-01, PRIN-02; also the substrate for savings accounting (REQ-METRIC-03).
- **Delivered by:** M1.4 (recording: admitted hashes in the `WorkerFinished` event payload via
  `policy.Hashes`), M1.13 (Inspector surface). **Verified by:** recording covered by `policy.TestHashes`;
  the Inspector surface by `ui/src/core/audit.test.ts` (`contextHashesFor`/`nodeIdForHash` — cross-referencing
  an admitted hash back to the node that produced it) and `ui/src/components/Inspector.test.tsx`, plus manual
  verification against a real run (`docs/EXECUTION.md`'s M1.13 notes).

### REQ-CTXPOL-04 — A web response is sent once
When an `http` output holds the same JSON value in `body` and in `bodyJson`, the engine shall send the AI step `body`
and leave `bodyJson` out. The stored output, its hash, and `${node.bodyJson.field}` references do not change. If the
two values differ, both are sent.
- **Rationale:** PRIN-05 — the step paid for the same text twice. `body` is the one that stays because it is the exact
  text, and a step that corrects a file needs its formatting.
- **Delivered by:** M2.26. **Verified by:** `contract.TestCompileSendsAWebResponseOnce`.

### REQ-CTXPOL-05 — A long text is sent as text
When a field of a JSON output holds a text of more than one line, the engine shall send the AI step that text with its
lines, under the name of the field and after the other fields. The stored output, its hash and `${node.field}` references
do not change. A text with a line that starts as another part of the context does (`--- from `) stays in JSON, so a
document cannot pass for an input or for the result of another step.
- **Rationale:** PRIN-05, PRIN-10. In JSON a document is one long line of escaped characters: it costs more, and a small
  model misses what is in it.
- **Delivered by:** M2.27. **Verified by:** `contract.TestCompileSendsLongTextsAsText`.
