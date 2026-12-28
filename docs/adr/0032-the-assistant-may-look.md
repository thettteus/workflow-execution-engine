# ADR 0032: The assistant may look at the project, with permission

- **Status:** Accepted
- **Date:** 2026-12-26, changed on 2026-12-27 before it was accepted on 2026-12-28

## Context

The assistant answers from the request, the workflow and the run on screen. Asked why a step fails on a file, it has
never seen the file, so it guesses. [ADR 0024](0024-ai-authoring-boundary.md) and REQ-AUTHOR-04 keep tools away from it
on purpose: what a model writes is not trusted.

Reading is not the same as acting, but it is not free of risk either. What the assistant opens is sent to the model the
person chose, which is often on somebody else's computer. And a file can hold text that tries to give orders.

[ADR 0029](0029-an-ai-step-may-read.md) proposes the same rule for the AI steps of a workflow: a model may look, and
only a step may act. This ADR decides it for the assistant alone, and does not depend on it.

Options for how the model asks:

1. **Tool calls of each provider.** Both model clients would learn them, whole and streamed, and small local models
   often do them badly.
2. **The answer itself.** The assistant already returns JSON that WEE checks. It gets one more form: a list of things to
   open. WEE opens them and asks again.
3. **The person attaches files.** Nothing is read by surprise, but the person must know which file matters, which is
   often the question.

## Decision

**Option 2. The assistant may read the project of the workflow, after the person allows it, up to a limit.**

1. **Permission.** A switch in the assistant, **Can look at the project**, off at the start. It is kept in the settings
   of the project for one model provider: allowing a local model does not allow a hosted one. The server checks it, and
   not only the page.
2. **What it can open.** The names of files, the text of one file, the lines of the project that have some words, the
   changes not committed, the last ten runs of this workflow, and one of those runs. There is no way to ask for anything
   that changes something.
3. **Where.** The folder the steps of the workflow work in. A path or a link that leaves it is refused.
4. **What never opens.** Files that usually hold secrets, by name (`.env`, keys, credentials), `.git`, and WEE's own
   folder. The same rule holds for the changes, for lists of names and for a search. A text with a private key is refused, and the
   values of the credentials WEE knows are hidden.
5. **The limit.** The assistant reads until half of the budget of the request is used, and the rest stays for the
   answer. The web app allows 120,000 tokens to a request that may read, not 30,000. So that a model that goes round in
   circles stops, there are also fixed limits: twelve rounds, forty things, 20,000 bytes of one thing and 200,000 of all.
   The first version of this decision had three rounds and 60,000 bytes. It cut short exactly the questions that need
   reading: find where something is, open it, open what it names.
6. **The record.** The person sees each thing as it is opened, and each refusal with its reason. The saved version keeps
   the names, not the texts, beside the tokens and the cost.
7. **What was opened before.** The next requests of the conversation carry the last eight things, opened again by the
   server under these same rules. A file that changed is read as it is now. The person can leave them out.
8. **Plan and questions.** With what it wants to open, the assistant may say its plan in a few lines. Where a person
   reads the answer, it may ask one question with two to four choices instead of guessing. The person chooses one or
   writes another.
9. **Testing.** The assistant starts no run. After a draft is saved, the person can press **Test** for each step it
   changed ([ADR 0022](0022-step-test-runs.md)). The button says the model, the limit and the run it takes results from.
   When the assistant may read this project, the result of that test goes to it by itself, as one request, and it answers
   or drafts a correction. When it may not, the person sends the result with one more press.

## Consequences

- The assistant can say what is in a file or why a run failed, instead of guessing.
- Each round sends the request again, so an answer that needed to look costs more and takes longer. One request can now
  use up to 120,000 tokens. What the provider kept from the call before costs less (REQ-BUDGET-07).
- **The rule about secrets goes by name.** A password written inside an ordinary file is sent if the assistant opens it.
  The switch says where the text goes, and it stays off for a project where that matters.
- A file can try to give orders. The most it can get is another file this decision already allows, or a draft, which a
  person reads before it is saved and which asks again before it changes anything.
- `wee draft` and the SDK do not look. They can later, through the same field of the request.
- To change with it: REQ-AUTHOR-04, the [threat model](../threat-model.md), and the line of ADR 0024 that says that the
  authoring function receives no tools. It still receives none that can change something.
