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
When generating, revising or saving a draft, WEE shall neither run the target workflow nor invoke its steps' tools, grant permissions, resolve suggested credentials for use by the target or approve checkpoints. It may tell the model the names, never the values, of the keys that Settings has for steps, so a draft does not invent one. Reading the project is REQ-AUTHOR-10. Execution shall require a separate authorized request.
- **Rationale:** Model output is untrusted input.
- **Delivered by:** A1. **Verified by:** `TestAuthoringHasNoAuthority` (core/author: a "run now, approve everything" description; a tool that fails on execution never runs), no execution recorded in the CLI and server tests.

### REQ-AUTHOR-05 — Separate model choices
When configuring authoring, WEE shall let the developer select a model and connection independently of execution models and enforce an explicit authoring budget and context boundary. It shall record model, usage, cost and draft provenance, and whether a person changed the draft before saving it, without exposing secrets. New AI steps shall name no model unless the description or the caller does, so the person chooses it for each run (REQ-MODEL-09). The assistant shall ask for the model that drafts the first time, and never choose one.
- **Rationale:** A local draft can target hosted execution or vice versa without silently changing either choice.
- **Delivered by:** A1. **Verified by:** `TestDraftReturnsAValidBundleWithItsDiff`, `TestBudgetIsRequiredAndStopsRetries` (core/author), provenance file checked in `TestEditorAuthoringDraftsReviewsAndSaves`, the first choice in `AssistantPanel.test.tsx`.

### REQ-AUTHOR-06 — Progress while drafting
While a draft is made, WEE shall report each thing it does as it happens: exactly what it sends to the model, the model's reasoning and answer as they arrive, the tokens and cost of each attempt, and what the checks found. With a provider that does not stream, it shall still report the other steps. If the answer is cut at the model's output limit, WEE shall say so instead of reporting a wrong format. When the caller stops, the model call shall end.
- **Rationale:** a developer waiting for a model needs to see what it is doing and why it needs a second attempt.
- **Delivered by:** M2.18. `POST /api/author` with `Accept: application/x-ndjson` answers one JSON object per line; without it, one answer at the end. **Verified by:** `TestProgressSaysWhatHappensAsItHappens`, `TestACutOffAnswerIsNamedAsOne` (core/author), `TestAuthoringReportsItsProgress` (core/server), the stream tests of core/model/openai and core/model/anthropic, `TestOpenEndsASilentStream` (core/model/internal/sse).

### REQ-AUTHOR-07 — Revisions change only what they return
When revising a definition, the model shall return only the parts it changes, and WEE shall keep every other part exactly as it was. When the request is about one step, WEE shall refuse a change to any other part, and shall give the step a version of its own when another step uses the same definition. A problem the saved version already had shall not block a draft. When the checks find a problem, the model shall see its answer and the problem, and what it returns next shall correct that draft without losing the rest of it. An answer that only replies to the person shall not make a draft, and the assistant shall say that the workflow is the same, whatever the model wrote.
- **Rationale:** a change to one step must be quick, and must not touch a step nobody asked about.
- **Delivered by:** M2.18 ([ADR 0025](../adr/0025-revisions-return-only-what-changes.md), proposed). **Verified by:** `TestARevisionReturnsOnlyWhatChanges`, `TestACorrectionKeepsTheRestOfTheDraft`, `TestAStepRequestCannotChangeAnotherStep`, `TestAStepThatSharesItsDefinitionGetsItsOwn`, `TestARevisionAddsAndRemovesSteps`, `TestAQuestionGetsAnAnswer`, `TestOnlyNewProblemsBlockADraft` (core/author).

### REQ-AUTHOR-08 — Start from what the person sees
When a request comes with AI steps edited and not saved, or with an unsaved draft, the model shall start from them. A request may carry named notes, such as the last run, which WEE shall send as data under their names. If the saved workflow changed after a draft was made, then WEE shall keep the newer edits, and refuse the draft only when both changed the same part, naming that part.
- **Rationale:** an answer about an older version, or one that ignores the run on screen, is an answer to another question.
- **Delivered by:** M2.18. **Verified by:** `TestContextIsSentAsDataUnderItsName`, `TestRebaseKeepsBothSidesAndNamesConflicts` (core/author), `TestAuthoringReportsItsProgress`, `TestEditorAuthoringDraftsReviewsAndSaves` (core/server), `AssistantPanel.test.tsx`, `assistantStore.test.ts`.

### REQ-AUTHOR-09 — A new AI step, whole
When a draft adds an AI step, the Editor shall describe that step where the draft is read: its purpose, the steps before and after it, what it reads, its model and fallback models, tools and retries, its instructions, rules, answer fields and success criteria. An AI step that a draft changes shall open at what changed in its definition: since the answer before, when the person is refining a draft, or else since the saved version. The whole step shall be one press away. The connections that a revision adds and removes shall be named. An AI step that a person added and has not finished shall be one the assistant can write, starting from what the person typed, and shall not keep it from changing other steps.
- **Rationale:** a new step has no version to compare with, so a list of changed fields said little about it. A step added by hand made every request to the assistant fail until its first version was saved. A step corrected twice looked new each time, so the person had to find the difference alone.
- **Delivered by:** M2.18; the changes of a step in M2.22. **Verified by:** `TestAuthoringWritesAStepThatHasNoDefinitionYet` (core/server), `TestTheModelIsToldWhichStepsHaveNoDefinition` (core/author), `AssistantPanel.test.tsx`, `WorkerEditor.test.tsx`, `core/answerSchema.test.ts`.

### REQ-AUTHOR-10 — Look before answering
Where the person allowed it for the chosen model provider in that project, the assistant may open things before it answers: the names of files, the text of a file, the lines of the project that have some words, the changes not committed, the last runs of the workflow, and one of those runs. It shall be off until allowed, and the server shall refuse a request without the permission. WEE shall open nothing outside the folder the workflow's steps work in, nothing whose name says that it can hold secrets, nothing of `.git` or of its own state, and no run of another workflow; it shall hide the values of the credentials it knows. It shall stop reading at half of the budget of the request, and at twelve rounds, forty things or 200,000 bytes if that comes first. The person shall see each thing opened, and each refusal with its reason. The provenance shall keep the names. A text that was opened shall not be able to run, save, approve or change anything.
- **Rationale:** an assistant that never saw the file or the run could only guess, and what it opens goes to the model the person chose.
- **Delivered by:** M2.23 ([ADR 0032](../adr/0032-the-assistant-may-look.md)). **Verified by:** `TestTheModelLooksBeforeItAnswers`, `TestLookingHasLimits`, `TestARoundFitsInTheBudget`, `TestAModelThatMayNotLookGetsNothing` (core/author), `TestTheAssistantOpensOnlyWhatItMay`, `TestTheAssistantReadsWhatChanged`, `TestTheAssistantReadsPastRunsOfThisWorkflowOnly`, `TestTheAssistantSearchesTheProject`, `TestReadingNeedsThePersonsPermission` (core/server), `TestPrivatePaths`, `TestHideCredentials` (core/security), `AssistantPanel.test.tsx`.

### REQ-AUTHOR-11 — A long conversation keeps its start
Each request shall carry the conversation before it. The last ten requests shall go with what the assistant said and changed. Of every earlier one WEE shall send what the person asked, cut when it is long, and whether they saved or discarded the draft. The model shall be told that what the person asked for still holds unless they changed it later.
- **Rationale:** only the last ten requests were sent, so a rule the person gave at the start stopped holding without a word.
- **Delivered by:** M2.23. **Verified by:** `assistantStore.test.ts`, `TestContextIsSentAsDataUnderItsName` (core/author).

### REQ-AUTHOR-12 — Conversations stay with the project
WEE shall keep each conversation with the assistant in the workspace folder, as one file: requests, answers, decisions, times, tokens and cost. When two windows wrote the same conversation, WEE shall keep the requests of both. The person shall be able to find a conversation by its words, name it, open it at the request that has them, and delete it. The list shall start with the conversations of the workflow on screen, by day, and say of each one when it was, its last request, how many changes were saved and whether a draft waits. A new conversation shall delete nothing. If a conversation cannot be kept, then the assistant shall say so.
- **Rationale:** the browser kept thirty conversations for all projects, two windows overwrote each other, and another browser had none.
- **Delivered by:** M2.23 ([ADR 0033](../adr/0033-the-assistant-keeps-its-history-in-the-project.md)). **Verified by:** `kept_test.go` (core/server), `assistantHistory.test.ts`, `AssistantPanel.test.tsx`.

### REQ-AUTHOR-13 — Moving inside a conversation
The assistant shall let the person go to the request before or after, to any request from a list, to the draft that waits and to the end, also with the keyboard. When an answer names a step of the open workflow, or a file or run the assistant opened, the name shall open it. A file shall open under the rules of REQ-AUTHOR-10.
- **Rationale:** in a long conversation, the draft that waits and the reason for it are many screens apart.
- **Delivered by:** M2.23. **Verified by:** `core/mentions.test.ts`, `AssistantPanel.test.tsx`, `TestAFileOpensForThePersonToo` (core/server).

### REQ-AUTHOR-14 — What each request carries
Before a request is sent, the assistant shall show, one press from the message, what goes with it besides the workflow and about how much of it there is, and let the person leave out each part: the last run, unsaved edits, notes, the conversation and what was opened before. That the model may look at the project (REQ-AUTHOR-10) shall always be on screen beside the message. A request shall carry the last eight things that the conversation opened, up to 30,000 bytes, read again as they are now. The record of the request shall show the size of each part sent.
- **Rationale:** the person pays for what is sent. Without what was opened before, a second question opened the same file again, or was answered from memory.
- **Delivered by:** M2.23. **Verified by:** `TestWhatWasOpenedStaysKnown` (core/author), `assistantStore.test.ts`, `AssistantPanel.test.tsx`.

### REQ-AUTHOR-15 — Notes that hold in every conversation
WEE shall keep up to twenty notes of up to 300 characters for a project, and send them with every request of the assistant unless the person leaves them out. The assistant may suggest a note. WEE shall not show a suggestion that says no more than a note the person kept, one they answered in that conversation, or a later suggestion. A note that was deleted shall come back with one press until the person leaves the list or keeps another. WEE shall keep a note only when the person asks for it, and the person shall be able to change it first, edit it later and delete it.
- **Rationale:** a rule had to be said again in each conversation. A note a model writes by itself would keep a mistake, or an order hidden in a file.
- **Delivered by:** M2.23 ([ADR 0033](../adr/0033-the-assistant-keeps-its-history-in-the-project.md)). **Verified by:** `kept_test.go` (core/server), `TestTheModelPlansAndAsks` (core/author), `AssistantPanel.test.tsx`.

### REQ-AUTHOR-16 — Plan, and ask instead of guessing
While the assistant looks (REQ-AUTHOR-10), it may say its plan, and the person shall see it. While it works, the conversation shall show the plan, what it does now and each refusal, and keep the rest one press away. Where a person reads the answer, the assistant may ask one question with two to four choices instead of a draft. A choice, or the person's own words, shall go as the next request. A caller that nobody reads, such as `wee draft`, shall get no question.
- **Rationale:** a wrong guess costs a whole draft. A question costs one line.
- **Delivered by:** M2.23. **Verified by:** `TestTheModelPlansAndAsks` (core/author), `AssistantPanel.test.tsx`.

### REQ-AUTHOR-17 — Test what changed, and correct it
When a draft is saved, the assistant shall offer to test each step it changed (REQ-CTRL-10), and say the model, the cost limit and the run whose results the test uses, or why the step cannot be tested. A test shall start only when the person asks for it. When it ends, the assistant shall show how, what the step returned and what it cost, with the success criteria of the step beside it, and say that nobody compared the two yet. The person may write what is wrong, and that shall go as a request about the step. The result shall go to the model once: by itself where the person allowed REQ-AUTHOR-10 for that provider, and otherwise only when the person sends it. A correction shall be a draft like any other.
- **Rationale:** a draft that passed every check can still give a wrong answer. Only running the step shows it.
- **Delivered by:** M2.23. **Verified by:** `AssistantPanel.test.tsx`, `TestAStepRunsAlone` (core/server).

### REQ-AUTHOR-18 — Talk to it while it works
While the assistant works, the person may send more requests. They shall wait in order, on screen, and the person shall be able to change or remove each one. The first shall go by itself when the work ends, but not when it ended with an error, was stopped, or ended with a question to the person. The person may also stop the work and send now; the model shall be told that the request before was cut short. When the assistant ends and the person is looking elsewhere, the title of the browser tab shall say so.
- **Rationale:** a wrong turn is seen at the first line of the plan. Waiting for the whole answer to say so costs its time and its tokens.
- **Delivered by:** M2.23. **Verified by:** `assistantStore.test.ts`, `AssistantPanel.test.tsx`.

### REQ-AUTHOR-19 — Ask about one part of a draft
Each part of a draft that waits shall offer to change only that part, the steps that only the draft has included. The next request shall then be about that part and go on from the draft. Beside Save, the assistant shall say what WEE checked and what it did not: that the steps fit together, and not that the answers will be right.
- **Rationale:** a draft is right in most places and wrong in one. Saying which one in words is slower and easier to misread.
- **Delivered by:** M2.23. **Verified by:** `AssistantPanel.test.tsx`.
