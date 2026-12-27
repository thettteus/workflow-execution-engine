# Spec — AI Workflow Authoring

**Prefix:** `REQ-AUTHOR` · **Status:** STABLE · **Principles:** PRIN-01, PRIN-05, PRIN-10

Use [definitions](definition.md), [connections](connections.md) and [contracts](contracts.md). D-13 is decided by [ADR 0024](../adr/0024-ai-authoring-boundary.md): the model returns a full bundle and WEE computes the diff. [ADR 0025](../adr/0025-revisions-return-only-what-changes.md) (proposed) changes that for revisions, which return only the parts they change. Acceptance includes a malicious prompt requesting immediate execution and a stale edit against a newer version.

### REQ-AUTHOR-01 — Draft from a description
When a developer describes a process, the Builder shall propose a DAG with node dependencies, Worker responsibilities, tools, connection references, input and output contracts, context policies, models, budgets, permissions and approval checkpoints. It shall flag missing bindings before a run.
- **Rationale:** A reviewer can identify every external dependency and cost boundary.
- **Delivered by:** A1. **Verified by:** `TestDraftReturnsAValidBundleWithItsDiff`, `TestCheckCatchesTheFeasibilityProblems`, `TestProblemsGoBackToTheModel` (core/author).

### REQ-AUTHOR-02 — Review incremental edits
When asked to revise a definition, the Builder shall display a diff against the selected version, including changes to permissions, spend and approvals. It shall name every setting of an AI step that changes, preserve the original on cancellation or conflict, and require explicit acceptance before saving a new version.
- **Rationale:** An edit must be attributable and reversible.
- **Delivered by:** A1. **Verified by:** `TestRevisionShowsOnlyWhatChanged`, `TestRevisionShowsTheTextThatChanged`, `TestRevisionNamesEverySettingThatChanged`, `TestContinuingADraftComparesWithTheSavedVersion` (core/author), `TestEditorAuthoringDraftsReviewsAndSaves` (core/server: a conflict is refused, base untouched), `TestDraftWritesAReviewableBundleAndRunsNothing` (cli), `AssistantPanel.test.tsx`.

### REQ-AUTHOR-03 — Portable definition
When accepting a draft, WEE shall validate the graph, schemas and referenced definitions using the same checks as manual workflows and reject invalid drafts with actionable diagnostics. An accepted bundle shall be editable, versionable and executable via SDK, CLI and Editor with equivalent canonical definitions.
- **Rationale:** REQ-DEF-01 and REQ-SDK-01 keep the workflow independent of the conversation.
- **Delivered by:** A1. **Verified by:** `TestAuthorRevisesAndAcceptReturnsARunnableWorkflow`, `TestAcceptRejectsAnInvalidBundle` (sdk), `TestAcceptRejectsAnInvalidDraft` (core/server), `wee validate` on a CLI draft in `TestDraftWritesAReviewableBundleAndRunsNothing`.

### REQ-AUTHOR-04 — No implicit authority
When generating, revising or saving a draft, WEE shall neither run the target workflow nor invoke its tools, grant permissions, resolve suggested credentials for use by the target or approve checkpoints. It may tell the model the names, never the values, of the keys that Settings has for steps, so a draft does not invent one. Execution shall require a separate authorized request.
- **Rationale:** Model output is untrusted input.
- **Delivered by:** A1. **Verified by:** `TestAuthoringHasNoAuthority` (core/author: a "run now, approve everything" description; a tool that fails on execution never runs), no execution recorded in the CLI and server tests.

### REQ-AUTHOR-05 — Separate model choices
When configuring authoring, WEE shall let the developer select a model and connection independently of execution models and enforce an explicit authoring budget and context boundary. It shall record model, usage, cost and draft provenance, and whether a person changed the draft before saving it, without exposing secrets. In the web app, new AI steps shall run on the model that drafts them when it is on this computer, unless the description names another.
- **Rationale:** A local draft can target hosted execution or vice versa without silently changing either choice.
- **Delivered by:** A1. **Verified by:** `TestDraftReturnsAValidBundleWithItsDiff`, `TestBudgetIsRequiredAndStopsRetries` (core/author), provenance file checked in `TestEditorAuthoringDraftsReviewsAndSaves`, the model of the steps in `assistantStore.test.ts`.

### REQ-AUTHOR-06 — Progress while drafting
While a draft is made, WEE shall report each thing it does as it happens: exactly what it sends to the model, the model's reasoning and answer as they arrive, the tokens and cost of each attempt, and what the checks found. With a provider that does not stream, it shall still report the other steps. If the answer is cut at the model's output limit, WEE shall say so instead of reporting a wrong format. When the caller stops, the model call shall end.
- **Rationale:** a developer waiting for a model needs to see what it is doing and why it needs a second attempt.
- **Delivered by:** M2.18. `POST /api/author` with `Accept: application/x-ndjson` answers one JSON object per line; without it, one answer at the end. **Verified by:** `TestProgressSaysWhatHappensAsItHappens`, `TestACutOffAnswerIsNamedAsOne` (core/author), `TestAuthoringReportsItsProgress` (core/server), the stream tests of core/model/openai and core/model/anthropic, `TestOpenEndsASilentStream` (core/model/internal/sse).

### REQ-AUTHOR-07 — Revisions change only what they return
When revising a definition, the model shall return only the parts it changes, and WEE shall keep every other part exactly as it was. When the request is about one step, WEE shall refuse a change to any other part, and shall give the step a version of its own when another step uses the same definition. A problem the saved version already had shall not block a draft. An answer that only replies to the person shall not make a draft.
- **Rationale:** a change to one step must be quick, and must not touch a step nobody asked about.
- **Delivered by:** M2.18 ([ADR 0025](../adr/0025-revisions-return-only-what-changes.md), proposed). **Verified by:** `TestARevisionReturnsOnlyWhatChanges`, `TestAStepRequestCannotChangeAnotherStep`, `TestAStepThatSharesItsDefinitionGetsItsOwn`, `TestARevisionAddsAndRemovesSteps`, `TestAQuestionGetsAnAnswer`, `TestOnlyNewProblemsBlockADraft` (core/author).

### REQ-AUTHOR-08 — Start from what the person sees
When a request comes with AI steps edited and not saved, or with an unsaved draft, the model shall start from them. A request may carry named notes, such as the last run, which WEE shall send as data under their names. If the saved workflow changed after a draft was made, then WEE shall keep the newer edits, and refuse the draft only when both changed the same part, naming that part.
- **Rationale:** an answer about an older version, or one that ignores the run on screen, is an answer to another question.
- **Delivered by:** M2.18. **Verified by:** `TestContextIsSentAsDataUnderItsName`, `TestRebaseKeepsBothSidesAndNamesConflicts` (core/author), `TestAuthoringReportsItsProgress`, `TestEditorAuthoringDraftsReviewsAndSaves` (core/server), `AssistantPanel.test.tsx`, `assistantStore.test.ts`.

### REQ-AUTHOR-09 — A new AI step, whole
When a draft adds an AI step, the Editor shall describe that step where the draft is read: its purpose, the steps before and after it, what it reads, its model and fallback models, tools and retries, its instructions, rules, answer fields and success criteria. An AI step that a draft changes shall open at what changed in its definition: since the answer before, when the person is refining a draft, or else since the saved version. The whole step shall be one press away. The connections that a revision adds and removes shall be named. An AI step that a person added and has not finished shall be one the assistant can write, starting from what the person typed, and shall not keep it from changing other steps.
- **Rationale:** a new step has no version to compare with, so a list of changed fields said little about it. A step added by hand made every request to the assistant fail until its first version was saved. A step corrected twice looked new each time, so the person had to find the difference alone.
- **Delivered by:** M2.18; the changes of a step in M2.22. **Verified by:** `TestAuthoringWritesAStepThatHasNoDefinitionYet` (core/server), `TestTheModelIsToldWhichStepsHaveNoDefinition` (core/author), `AssistantPanel.test.tsx`, `WorkerEditor.test.tsx`, `core/answerSchema.test.ts`.
