# ADR 0031: A limit keeps what was paid for

- **Status:** Proposed
- **Date:** 2026-12-26

## Context

PRIN-05 stops a run before it spends past its limit. The way it stopped also threw work away:

- **An answer cut at its output limit was lost.** A model that needed 3,500 tokens and had 3,000 stopped in the middle
  of its JSON. The answer failed its check, and the retry paid for all of it again.
- **Steps already at work were cancelled** when another step crossed a cost or token limit. Their calls were billed, and
  their answers were dropped.
- **A run could fail on its last step.** All the work was done, and the run still ended as "budget exceeded".
- **A run that stopped could not go on.** The limit was frozen with the run, so the person changed the workflow and
  started again from the first step.

Options:

1. **Keep the hard stop.** Simple, and each stop near the end wastes the most.
2. **Let a run pass its limit by a margin**, such as 20%. The limit then means something else, and still wastes what is
   just above the margin.
3. **Stop only what has not started, and let a person raise the limit of that run.**

## Decision

**A limit decides what may start. It does not throw away what is paid for.**

1. **One more call for a cut answer.** When an answer stops at its output limit, WEE asks the model once for the rest,
   and joins the two. A second cut is a failure that names the setting to raise.
2. **Steps at work finish.** After a cost or token limit is crossed, no other step or model call starts, and the ones
   running keep their results.
3. **A finished run is a finished run.** When nothing was left to start, the run succeeds with a warning that names the
   limit it passed.
4. **A person may raise the limit of one run and go on.** The new limit must be above the old one and above what is
   spent. The run records it as `BudgetRaised`. The workflow keeps its own limit, and so does the next run.

The duration limit still cuts a call in the middle. Time is what it limits.

## Consequences

- A run can pass its cost or token limit by the work already started: at most one attempt of each step running at that
  moment, plus one call to finish a cut answer. The limit was already checked only between steps, so this is not new,
  and the documents now say it.
- **`wee run` returns 0, not 2, for a run that passed its limit in its last steps.** A script that read 2 as "too
  expensive" must read the warning in `--json`.
- Only a person raises a limit. A workflow, a model or a watch cannot.
- A run that is repeated starts from the limit of the workflow, not from the raised one.
- To change with it: PRIN-05's "halt" in the [constitution](../CONSTITUTION.md) stays true for what has not started.
  REQ-BUDGET-01 and REQ-BUDGET-02 say the rest.
