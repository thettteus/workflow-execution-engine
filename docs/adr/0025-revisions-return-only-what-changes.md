# ADR 0025: A revision returns only the parts it changes

- **Status:** Proposed
- **Date:** 2026-12-23
- **Amends:** [ADR 0024](0024-ai-authoring-boundary.md), for revisions of an existing workflow. Its other
  decisions stand: WEE computes the diff, a draft stays with the caller until it is saved, and authoring has
  no authority to run or approve anything.

## Context

ADR 0024 has the model return the whole `{workflow, workers}` bundle, for a new workflow and for a change to
one. It left a smaller format for later, behind a new ADR, if whole bundles became a measured problem. Three
problems showed up in use:

- **Time and cost.** `examples/pr-review-autofix` has 21 steps and 7 AI definitions, 22,331 characters of
  JSON. The definition of its `fixer` step is 3,460. Changing one rule of that step made the model write six
  times the text that could change, and the person waited for all of it.
- **Changes nobody asked for.** The model wrote every step again, so it could change any of them. "Change
  only this step" was a sentence in the instructions, and WEE could only list what went beyond it.
- **Cut answers.** A long workflow could reach the model's output limit, and a cut bundle is no draft.

Options:

1. **Keep the whole bundle.** Simple, and it keeps the three problems.
2. **Edit operations** on paths, as JSON Patch has. Shortest, but a model gets paths wrong: a wrong path
   changes the wrong place or fails with an error a person cannot act on. ADR 0024 rejected it for that.
3. **Whole parts by ID.** The model returns each step and each AI definition it changes, complete, under the
   ID it already has. There is no path to get wrong, and an unknown ID is a new part.

## Decision

**A revision returns only the parts it changes, each one whole and under its ID, and WEE puts them in place.**

- The format is the bundle of ADR 0024 with every part optional, plus `removedSteps` and `reply`. Connections,
  inputs, limits and defaults are replaced whole when the answer has them. What the answer leaves out stays
  exactly as it was. A new workflow is a revision of nothing, so its answer has every part.
- `reply` says in a few sentences what changed and why. An answer with only `reply` answers a question and is
  not a draft.
- **A request about one step is a limit, not an instruction.** The format then has room for that step and its
  definition only, and WEE refuses any other part. The refusal goes back to the model within the same attempts
  and budget. A draft that still goes beyond the step cannot be saved; the person can ask again for the whole
  workflow. When another step uses the same definition, the changed step gets a version of its own.
- WEE checks the whole workflow that results, as before. A problem the saved version already had does not stop
  the person from saving a draft that did not cause it.
- **Newer edits are kept.** When the saved workflow changed after the draft was made, WEE moves the draft onto
  the new version. It refuses only when both changed the same part, naming it, or when the two no longer fit
  together.
- **The model starts from what the person sees.** A request can carry steps edited on screen and not saved yet,
  and notes such as the last run, which the model reads as data.

## Consequences

- A small change costs a small answer, and the parts around it cannot move.
- A model that ignores the format and returns the whole bundle still works: a part that is the same is no
  change.
- A definition returned with another version number stands for the one with that ID, and WEE keeps the number.
  Version numbers stay WEE's to give when a draft is saved.
- Moving a step's place needs the full list of connections in the answer. That list is short next to the
  definitions.
- The library save no longer refuses every draft of an older version. It has to compare three versions, which
  is more code to keep right than one hash.
- The SDK and the CLI use the same format. Limiting a change to one step is in the Editor only.
