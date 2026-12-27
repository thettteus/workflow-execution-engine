# ADR 0027: An approval can also answer in later runs of the same step

- **Status:** Proposed
- **Date:** 2026-12-25

## Context

A workflow that runs often asks the same question every time: may this step write this file, may it run this
command? The owner asked for a way to skip the question the next times. Today the only one is a run started with
`--allow-mutations-without-approval`, which allows everything in that run. The app does not offer it.

The product plan says that approval must not be removed for convenience, and that model output cannot grant
permissions. So what matters is who said yes, to what, until when, and whether the record shows it.

Options:

1. **Let the app start runs without approvals.** One choice would cover every step, commands and publishing
   included, and also the steps added later.
2. **A rule in the workflow file**, such as a step that never asks. A shared template or a draft of the assistant
   would bring the permission along.
3. **Let a person's approval of one step stand**, kept beside the saved workflow, and ask again when anything but
   the text of a file is different.

## Decision

**A person can let an approval stand. Later runs of the same saved workflow then do the same thing without asking,
until the person takes it back.**

1. **What it covers.** One step doing one operation with one input, once its references are resolved. When the tool
   names the field that holds the text it writes (`text` in the described mutation, today only a file write), that
   text may be different, because a run that writes a report writes a new one each time. Another path, command,
   address, header or body asks.
2. **Who gives it.** A person, in the decision that approves the step. It is kept in the library entry
   (`meta.json`) and not in the workflow, so a definition, a template, a draft or a model output cannot carry one.
   A copy of a workflow starts with none, and an approval goes when its step does, or when a new version makes the step
   do something else.
3. **The record.** A step that goes on this way logs one `ApprovalGranted` with what it did and `standing`: the run
   the person approved it in, and when. There is no `ApprovalRequested`, because nobody was asked. No event type is
   added. A request now carries `standingKey`, what an approval of it would cover.
4. **A step sent back asks.** Once a person rejects a step or requests changes to it, it asks for the rest of that
   run, whatever stands.
5. **Taking it back.** The settings of the step say what it does without asking and since when, and offer **Ask
   again**. The approval is looked up when the step is about to act, so taking it back also counts for a run in
   progress.

## Consequences

- A workflow that a watch starts can finish on its own when its only question was answered before.
- Whoever lets a write stand no longer reads what the model puts in that file. The review says so before they
  choose, and each run still records the whole text.
- The same command, or a commit with the same message, can do something else when the files around it changed. An
  approval covers the words, as it did before.
- The folder a step works in comes from `wee.yaml`. Changing it there changes which file an approval reaches.
- `wee run` and the SDK ask as before: only the control plane has a library. The opt-in for a whole run stays as it
  was.
- Every change is still approved by a person at least once, and each approval that stands names one action. The
  owner decides whether that keeps the rule of the product plan.
