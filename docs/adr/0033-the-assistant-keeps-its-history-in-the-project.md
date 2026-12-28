# ADR 0033: The assistant keeps its conversations and notes in the project

- **Status:** Accepted
- **Date:** 2026-12-27, accepted on 2026-12-28

## Context

The conversations with the assistant live in the browser. It keeps thirty, for all the projects it ever opened on the
same address. With two windows, the last one to write wins and the other loses what was said. Another browser, or a
cleared one, starts with nothing. The rest of the work, which is the workflows, the runs and the settings, is in the
workspace folder of the project (`.workflow`).

Something is also missing between one conversation and the next. A rule such as "we write labels in Portuguese" has to be
said again in each one.

Options for where to keep them:

1. **In the browser, better.** One entry for each conversation solves the two windows. It does not solve another browser
   or a cleared one, and the project does not own what was decided about it.
2. **In the workspace folder, one file for each conversation and each note.** The server already keeps everything else
   there.
3. **In Git, with the project.** A team would share them. A conversation has half-formed requests and whatever somebody
   pasted, so sharing must be a choice, and it is not one this decision can make for everybody.

Options for the notes, which are what holds in every conversation:

1. **The model writes them.** It is what most assistants do. A mistake, or an order hidden in a file it read, would then
   stay and act in every later request.
2. **The model suggests, and the person keeps.** One more press, and nothing is remembered that nobody read.

## Decision

**Both live in the workspace folder, one file each. The model never writes a note.**

1. **Files.** `assistant/conversations/<id>.json` and `assistant/notes/<id>.json`. The editor writes a conversation as
   it goes: requests, answers, decisions, times, tokens and cost. Not kept: what was sent word by word, the reasoning of
   the model, and drafts already saved or discarded.
2. **Two windows.** Each file is written against the version it was read at. If it changed since, the server refuses
   and the window joins both by request: nothing that was said in either is lost.
3. **What stays in the browser.** The message being written, and which conversation is on screen.
4. **Moving.** The conversations of this project that are in a browser go to the folder the first time the editor opens.
   One about a workflow this project does not have stays in the browser, because it belongs to another project.
5. **Notes.** At most twenty, of at most 300 characters. Each goes with every request of the assistant in this project,
   to the model the person chose, and is shown among what is sent. The assistant can suggest one. The person keeps it,
   changes it first, or says no. Every note can be edited and deleted.
6. **Reading.** The assistant cannot open this folder ([ADR 0032](0032-the-assistant-may-look.md) closes all of
   `.workflow`). A conversation reaches a model only when the person goes on with it.

## Consequences

- A conversation is there in another browser and after the browser is cleared, and goes with a copy of the folder.
- `.workflow` is ignored by Git, so notes and conversations are not shared with the team. Notes could move to a file of
  the project later; the format allows it.
- Whoever can read the folder can read the conversations, as with the runs. Something secret that was pasted in one is
  in a file until the conversation is deleted.
- A version that was saved from a draft keeps the request and the answer beside it, so its history says why. Deleting
  the conversation does not delete them.
- Whoever can call the server can read, write and delete them, as with the workflows. The server still has no accounts.
- Notes cost tokens in every request: about 1,500 when all twenty are full.
