# ADR 0024: AI authoring returns a full bundle, and WEE computes the diff

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

A1 ([ROADMAP](../ROADMAP.md)) lets a model draft or revise a workflow from a description
([spec/authoring.md](../spec/authoring.md)). Decision D-13 in [PRODUCT-PLAN.md](../PRODUCT-PLAN.md) asks
whether the model returns a full bundle or an incremental patch. Three more questions need answers
before any code: where a draft lives before it is accepted, how authoring is recorded, and what
authoring may never do (REQ-AUTHOR-04).

The step 2 feasibility check (ROADMAP, A1) drafted 10 descriptions with one authoring Worker. A capable
hosted model returned 10 valid full bundles with no retries. Qwen3 4B, running locally, returned 6 valid
bundles out of 10 after retries. Even those 6 had problems the schema checks missed: a 100-token
budget, a terminal command with its arguments inside the command name, and a node that only echoed
"Patch approved", so it looked like an approval step without being one.

Options for D-13:

1. **Full bundle.** The model returns the whole workflow and every Worker it uses. WEE validates the
   bundle and computes a structural diff against the base version.
2. **Patch.** The model returns operations against the base version, such as add a node or change a
   field. That uses fewer output tokens on large workflows, but each operation must address the base
   correctly. A wrong path applies silently or fails with a diagnostic the person cannot act on. The
   person would review what the model claims to change, not what actually changes.

## Decision

**The model returns a full bundle, and WEE computes the diff.** A draft is `{workflow, workers}`, in the
same shape as the workflow and Worker files. WEE computes the diff between the base version and the
draft. The model never reports the diff. The diff lists changes to budgets, tools, approval checkpoints,
and models first (REQ-AUTHOR-02).

**Every draft runs through the same checks as a manual workflow** (REQ-AUTHOR-03). Authoring adds checks
for the problems the feasibility check found. Each finding is a diagnostic the person sees, not a
silent fix:

- a tool name that is not registered;
- a `${node.field}` reference with no producing node upstream, or a field missing from that node's
  output schema;
- a terminal command that contains spaces;
- an AI step whose token budget is below a fixed minimum;
- a node whose name or command claims an approval but that is not an approval checkpoint.

Lists the model omitted, such as `tools` or `rules`, default to empty before validation.

**A draft lives only with the caller until it is accepted.** The SDK returns a value. The CLI writes
files to a path the person names. The Editor keeps the draft in the open tab. WEE writes nothing to the
workspace for a draft, so cancelling discards it and leaves the base version untouched. Accepting a
draft saves it through the existing paths: library save in the Editor, with its stale-version check
(`expectedHash`), and plain files for the CLI and SDK.

**Authoring is recorded as provenance, not as an execution.** A draft carries its provenance: the
authoring connection name, provider, and model, token usage and cost, the base version hash, and a hash
of the description. It never carries keys or headers (REQ-AUTHOR-05). When the Editor saves an accepted
draft, the provenance is written beside the version as `versions/<hash>.authoring.json`. Authoring calls
the model with the contract compiler and enforcer directly (`contract.Compile`, `contract.Enforce`). It
does not start an execution, so drafts never appear in run history or metrics.

**What authoring may never do** (REQ-AUTHOR-04): the authoring function receives a model client, an
authoring budget, the description, and an optional base bundle. It never receives a scheduler, a tool
registry, credentials for the target's connections, or approval handles. It therefore cannot run the
target workflow, call its tools, grant permissions, resolve credentials, or approve a checkpoint. A
description that asks to "run it now" produces, at most, a draft. Running requires a separate request
through the existing run paths.

**The person authoring picks the model.** Any configured connection, hosted or local, can author. Its
model and budget are chosen apart from the execution models in the draft (REQ-AUTHOR-05). The
documentation recommends a capable hosted model and says that small local models produce drafts that
need careful review.

## Consequences

- One validation path serves manual and authored workflows. The extra authoring checks also help people
  who write workflows by hand.
- Revising a large workflow costs output tokens for the whole bundle. If that becomes a measured problem,
  a patch format can be added later behind the same diff and checks. That change needs a new ADR.
- A draft is lost if the Editor tab closes before it is saved. This is accepted: drafts are cheap to
  regenerate, and storing them would be a new kind of workspace state with no requirement asking for it.
- CLI and SDK saves have no stale-version check, because plain files have no version history. Version
  control of those files is left to the person, as it is today.
- The no-authority boundary is enforced by the function's inputs, so tests can prove it by
  construction. Tests still cover a prompt that asks to run now.
