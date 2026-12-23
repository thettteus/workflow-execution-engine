# Spec — AI Workflow Authoring

**Prefix:** `REQ-AUTHOR` · **Status:** STABLE · **Principles:** PRIN-01, PRIN-05, PRIN-10

Use [definitions](definition.md), [connections](connections.md) and [contracts](contracts.md). D-13 is decided by [ADR 0024](../adr/0024-ai-authoring-boundary.md): the model returns a full bundle and WEE computes the diff. Acceptance includes a malicious prompt requesting immediate execution and a stale edit against a newer version.

### REQ-AUTHOR-01 — Draft from a description
When a developer describes a process, the Builder shall propose a DAG with node dependencies, Worker responsibilities, tools, connection references, input and output contracts, context policies, models, budgets, permissions and approval checkpoints. It shall flag missing bindings before a run.
- **Rationale:** A reviewer can identify every external dependency and cost boundary.
- **Delivered by:** A1. **Verified by:** `TestDraftReturnsAValidBundleWithItsDiff`, `TestCheckCatchesTheFeasibilityProblems`, `TestProblemsGoBackToTheModel` (core/author).

### REQ-AUTHOR-02 — Review incremental edits
When asked to revise a definition, the Builder shall display a diff against the selected version, including changes to permissions, spend and approvals. It shall preserve the original on cancellation or conflict and require explicit acceptance before saving a new version.
- **Rationale:** An edit must be attributable and reversible.
- **Delivered by:** A1. **Verified by:** `TestRevisionShowsOnlyWhatChanged`, `TestRevisionShowsTheTextThatChanged`, `TestContinuingADraftComparesWithTheSavedVersion` (core/author), `TestEditorAuthoringDraftsReviewsAndSaves` (core/server: stale accept refused, base untouched), `TestDraftWritesAReviewableBundleAndRunsNothing` (cli), `AssistantPanel.test.tsx`.

### REQ-AUTHOR-03 — Portable definition
When accepting a draft, WEE shall validate the graph, schemas and referenced definitions using the same checks as manual workflows and reject invalid drafts with actionable diagnostics. An accepted bundle shall be editable, versionable and executable via SDK, CLI and Editor with equivalent canonical definitions.
- **Rationale:** REQ-DEF-01 and REQ-SDK-01 keep the workflow independent of the conversation.
- **Delivered by:** A1. **Verified by:** `TestAuthorRevisesAndAcceptReturnsARunnableWorkflow`, `TestAcceptRejectsAnInvalidBundle` (sdk), `TestAcceptRejectsAnInvalidDraft` (core/server), `wee validate` on a CLI draft in `TestDraftWritesAReviewableBundleAndRunsNothing`.

### REQ-AUTHOR-04 — No implicit authority
When generating, revising or saving a draft, WEE shall neither run the target workflow nor invoke its tools, grant permissions, resolve suggested credentials for use by the target or approve checkpoints. Execution shall require a separate authorized request.
- **Rationale:** Model output is untrusted input.
- **Delivered by:** A1. **Verified by:** `TestAuthoringHasNoAuthority` (core/author: a "run now, approve everything" description; a tool that fails on execution never runs), no execution recorded in the CLI and server tests.

### REQ-AUTHOR-05 — Separate model choices
When configuring authoring, WEE shall let the developer select a model and connection independently of execution models and enforce an explicit authoring budget and context boundary. It shall record model, usage, cost and draft provenance without exposing secrets.
- **Rationale:** A local draft can target hosted execution or vice versa without silently changing either choice.
- **Delivered by:** A1. **Verified by:** `TestDraftReturnsAValidBundleWithItsDiff`, `TestBudgetIsRequiredAndStopsRetries` (core/author), provenance file checked in `TestEditorAuthoringDraftsReviewsAndSaves`.
