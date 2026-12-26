# ADR 0026: A person can edit the proposed text and approve it in one decision

- **Status:** Proposed
- **Date:** 2026-12-23

## Context

At an approval checkpoint a person can approve, reject ([ADR 0016](0016-safe-mutation-approval-checkpoints.md))
or request changes ([ADR 0019](0019-request-changes-at-approval-checkpoints.md)). When a proposed file needs one
word fixed, all three are wrong: approving writes the mistake, rejecting ends the run, and requesting changes
pays for a model call and brings a new text to read from the start. The owner asked to correct the text in the
diff itself.

The text a tool step writes usually comes from an AI step, through a reference such as `${fixer.content}`.
Later steps can read the same output, for example to write the commit message. So the question is what an edit
changes, and how the record shows who wrote what.

Options:

1. **Change only what the tool step writes.** Later steps would still read the old text, and the write would no
   longer follow from the outputs in the record.
2. **Record the edit and ask again.** The person would approve twice what they just wrote.
3. **Put the text in the output it came from**, as a new output that names the one it replaces, and let the
   same decision cover the write.

## Decision

**An edit replaces the text in the output of the AI step that wrote it, and approves the write in the same
decision.**

1. **What can be edited.** A checkpoint offers an edit when the tool says which input field holds the text it
   writes (`text` in the described mutation) and that field takes its whole value from one field of one AI
   step's output. Any other checkpoint offers the decisions it had.
2. **Same rules for the person's text.** The edited output must pass the AI step's contract. If it does not, the
   edit is refused with the reason and the checkpoint stays open.
3. **The record.** The edited output is stored and logged as `ArtifactCreated` for the AI step, with `editedFrom`
   naming the output it replaces. `ApprovalGranted` follows, with `edited` (`nodeId`, `path`, `from`, `to`) and
   `grants`, the checkpoint of the edited proposal, so the write does not ask again. No event type is added. The
   model's own output stays in the artifact store. The output is logged first: if the process stops between the
   two, the edited proposal asks for approval, and nothing is written without one.
4. **What runs.** Steps that finished are not repeated, and no model is called. Steps that run after the decision
   read the edited output.
5. **Evaluations judge what each step read and wrote.** The person's text never counts as the model's answer.

## Consequences

- A small correction costs no model call and does not use one of the three change requests.
- A step that already checked the old text, such as `verify-fix` in `pr-review-autofix`, does not check the new
  one. The person who edits takes that on, and the record shows that the edit came after the check. Requesting
  changes still runs those steps again.
- A tool other than `filesystem` offers edits once it names its text field.
- The control plane accepts `edit` on an approval and refuses it on any other decision. The SDK and the CLI
  approve and reject as before.
