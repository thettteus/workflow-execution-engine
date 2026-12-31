# adr/ — Architecture Decision Records

One file per irreversible or contested technical choice — context, the decision in active voice, and its
consequences. Laws live in [../CONSTITUTION.md](../CONSTITUTION.md) (process law: "Decisions live in
ADRs"); a pinned ADR is not re-litigated mid-implementation — changing it takes a new ADR that supersedes
it, never an edit in place.

## Adding one

Copy [0000-template.md](0000-template.md), number it the next free `NNNN`, and fill in exactly one
decision. Reference `docs/VISION.md`/`docs/ROADMAP.md` sections for background rather than restating them.

## Index

| ADR | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-harness-oriented-docs.md) | Docs structured for coding-agent harness consumption (AGENTS.md, ARCHITECTURE.md, adr/ index) | Accepted | 2026-07-15 |
| [0002](0002-language-runtime.md) | Go for Core/CLI/SDK; TypeScript confined to the UI | Accepted | 2026-07-14 |
| [0003](0003-serialization-format.md) | YAML canonical authoring, JSON canonical wire/storage, loss-free round-trip | Accepted | 2026-07-14 |
| [0004](0004-content-addressing.md) | SHA-256 over canonical JSON for artifact and cache keys | Accepted | 2026-07-14 |
| [0005](0005-contract-validation.md) | JSON Schema draft 2020-12 via `santhosh-tekuri/jsonschema/v6` | Accepted | 2026-07-14 |
| [0006](0006-model-provider-integration.md) | Model providers via hand-rolled `net/http` clients, no vendor SDKs | Accepted | 2026-07-15 |
| [0007](0007-event-log-hash-chain.md) | Hash-chained event log (tamper-evident by construction) | Accepted | 2026-07-15 |
| [0008](0008-tool-backed-graph-nodes.md) | Tool-backed graph nodes: Node-level (not Worker-level) extension, optional-interface event bridge | Accepted | 2026-07-17 |
| [0009](0009-live-event-transport.md) | Live event stream over Server-Sent Events (stdlib, zero-dep), not WebSocket | Superseded by [0010](0010-websocket-transport.md) | 2026-07-18 |
| [0010](0010-websocket-transport.md) | Live event stream over WebSocket (`github.com/coder/websocket`), superseding 0009 | Accepted | 2026-07-18 |
| [0011](0011-workflow-level-inputs.md) | Workflow-level `Inputs`/`${input:NAME}` — a distinct, non-secret, per-run placeholder form | Accepted | 2026-07-19 |
| [0012](0012-local-control-plane.md) | Local control-plane persistence and run-control model — in-workspace settings, run registry, transport-derived progress | Accepted | 2026-07-21 |
| [0013](0013-connections-model.md) | Connections as non-secret reference bundles (provider + source); forges never become Core concepts; Kimi via OpenAI-compatible base URL | Accepted | 2026-07-21 |
| [0014](0014-notifications-model.md) | Notifications event-derived and local (in-app + browser/OS), configurable rules; delivery to external channels stays workflow-defined | Accepted | 2026-07-21 |
| [0015](0015-ui-shell-and-visual-system.md) | UI product shell & visual system — expressive-but-disciplined visual law, design tokens + light/dark, multi-document tabs, a11y guardrails | Accepted | 2026-07-21 |
| [0016](0016-safe-mutation-approval-checkpoints.md) | Persistent human-approval checkpoints before the first mutation — ApprovalRequested/Granted/Rejected events, decision recorded in the hash-chained log, surviving UI disconnect and `wee serve` restart | Accepted | 2026-07-22 |
| [0017](0017-worker-description-field.md) | Optional human-facing `Worker.description` field, distinct from `objective`; hashed as part of the definition, never compiled into model context (narrow M1.6 domain-freeze exception) | Accepted | 2026-07-22 |
| [0018](0018-model-cascade.md) | Model cascade on the Worker (cheaper tier first, escalate only on Contract violation), recorded as a new `ModelEscalated` event (narrow M1.6 domain-freeze exception + catalog extension) | Accepted | 2026-12-04 |
| [0019](0019-request-changes-at-approval-checkpoints.md) | Request changes at an approval checkpoint — `ApprovalChangesRequested` event, optional `revise` node field, resume from the producing Worker with the feedback in its context, at most three rounds per target | Accepted | 2026-12-05 |
| [0020](0020-run-level-model-override.md) | Run-level model override — a run names one `{provider, model}` that replaces every Worker's model and cascade, applied at assembly, recorded in the run parameters and pinned Workers | Accepted | 2026-12-05 |
| [0021](0021-plain-language.md) | Plain product language with stable serialized names (PRIN-04) | Accepted | 2026-12-05 |
| [0022](0022-step-test-runs.md) | Step test runs — one recorded execution of the narrowed workflow, upstream steps reused from the newest run where they did the same thing, excluded from metrics | Accepted | 2026-12-06 |
| [0023](0023-local-dataset-storage.md) | Reviewed datasets live in the workspace as files: `dataset.json`, append-only `reviews.jsonl`, write-once digest-checked `versions/v<N>.json`; corrections go to the artifact store | Accepted | 2026-12-11 |
| [0024](0024-ai-authoring-boundary.md) | AI authoring returns a full `{workflow, workers}` bundle; WEE validates it and computes the diff; drafts stay with the caller until accepted; provenance beside the saved version; the authoring function never receives a scheduler, tools, credentials, or approvals | Accepted | 2026-12-20 |
| [0025](0025-revisions-return-only-what-changes.md) | A revision returns only the parts it changes, whole and by ID, and WEE puts them in place; a request about one step is a limit WEE enforces; newer saved edits are kept (amends 0024) | Proposed | 2026-12-23 |
| [0026](0026-approve-with-an-edit.md) | A person can edit the proposed text and approve it in one decision; the text replaces the AI step's output as a new recorded output and must pass its contract | Proposed | 2026-12-23 |
| [0027](0027-approvals-that-stand.md) | An approval can also answer in later runs of the same step of a saved workflow; it covers one action and any text a file write carries, is kept outside the workflow file, and can be taken back | Proposed | 2026-12-25 |
| [0028](0028-limits-with-a-reason.md) | The Phase 1 non-goals give way to a shorter list, where each limit has a reason and says what would change it | Accepted | 2026-12-25 |
| [0029](0029-an-ai-step-may-read.md) | A model may look and only a step may act: an AI step can use the read-only tools it lists, up to the number of calls it declares | Proposed | 2026-12-25 |
| [0030](0030-settings-reach-a-resumed-run.md) | A run that starts, goes on or is repeated uses the Settings of that moment; its workflow and inputs stay as recorded; the workspace root in Settings only reaches a `wee.yaml` that asks for it | Proposed | 2026-12-25 |
| [0031](0031-a-limit-keeps-what-was-paid-for.md) | A cost or token limit stops what has not started and keeps what was paid for: a cut answer is finished with one more call, steps at work finish, and a person can raise the limit of one run and go on | Proposed | 2026-12-26 |
| [0032](0032-the-assistant-may-look.md) | The assistant may read the project of a workflow after the person allows it for one model provider: files, a search, changes not committed and past runs, up to half of the budget, never what usually holds secrets, with each thing shown; it can plan and ask, and only the person starts a test (amends 0024) | Accepted | 2026-12-26 |
| [0033](0033-the-assistant-keeps-its-history-in-the-project.md) | Conversations with the assistant and short notes live in the workspace folder, one file each, and two windows join instead of overwriting; the assistant suggests a note and only a person keeps one | Accepted | 2026-12-27 |
| [0034](0034-an-ai-step-names-the-inputs-it-reads.md) | An AI step reads an input of the run only when its context policy names it, in `params.inputs`; the text is stored with what the step saw (extends 0011) | Accepted | 2026-12-28 |
| [0035](0035-search-by-meaning-with-small-local-models.md) | A search of documents can use an embedding model and a reranker from a model server on the person's computer, named by the step or chosen in Run; without them it matches words, a chosen one that fails stops the run, and the record says why each passage is there | Accepted | 2026-12-29 |
| [0036](0036-an-ai-step-may-leave-its-model-to-the-run.md) | An AI step may name no model: the person chooses it for each run, a run without one does not start, and WEE never chooses (extends 0020) | Accepted | 2026-12-30 |

IDs are stable: never renumbered, never reused. A superseded ADR keeps its number and gets `Status:
Superseded by ADR-NNNN` — see [spec/README.md](../spec/README.md) for the project-wide ID scheme (`ADR-NNNN`
alongside `PRIN-NN`, `REQ-*`, `NFR-*`, `M<phase>.<n>`).
