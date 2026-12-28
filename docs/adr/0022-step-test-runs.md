# ADR 0022: Step test runs

- **Status:** Accepted
- **Date:** 2026-12-06, changed on 2026-12-27 before it was accepted on 2026-12-28

## Context

A person building a step can only learn whether it works by running the whole workflow. That run may need
workflow inputs, spends on every AI step before the one being built, and reaches the step only after the
steps before it succeed. Tool sandbox failures (a command or host missing from the workflow's allowlist,
REQ-TOOL-03) surface only then. REQ-UI-43 asks for a "Test step" action that runs one step on its own and
shows its output.

A step reads two kinds of values it does not own: workflow inputs (`${input:NAME}`, REQ-INPUT-01) and the
outputs of the steps before it (`${<step>.<path>}` placeholders for tool steps, the resolved context for AI
steps, REQ-CTXPOL-01). A test has to supply both.

Options considered:

1. **Run the whole workflow and rely on the cache.** No new concept, but every upstream step without a
   cache hit runs and spends, the steps after the one under test run too, and the result is a full run.
2. **Run up to the step.** A scheduler option stops after the step. Upstream steps still run on a cache miss,
   and the engine learns a run shape only the editor needs.
3. **Validate without executing.** Resolve placeholders, check the allowlist and the input schema, and stop.
   Cheap and spend-free, but it cannot answer whether the step works.
4. **A step test execution.** The service narrows the workflow to the step and the steps it depends on,
   treats those upstream steps as already finished with outputs taken from a recorded run of the same
   workflow (or values the person enters), and runs only the step. The engine already runs a graph with some
   steps precompleted: that is how a resumed execution reuses finished steps (REQ-CTRL-03, ADR 0012).

## Decision

We will run a step test as its own recorded execution of the narrowed workflow, with the upstream steps
precompleted from a recorded run or from entered values, and the step under test as the only step that
executes (option 4).

1. **Request.** `POST /api/step-tests` names the workflow, the step, the workflow input values, and the
   source of upstream outputs: a recorded execution id, or a JSON value per upstream step. When no source is
   given, the service uses the latest finished execution of the same workflow version in which those
   upstream steps succeeded, and refuses with a clear message when none exists.
2. **Narrowing.** The test graph holds the step and its ancestors, nothing downstream. Upstream steps are
   precompleted through the existing resume seam (`Scheduler.run` with a `precompleted` set and a fresh
   execution id). The step's Worker or tool definition, the workflow's sandbox (`wee.yaml`), connections,
   the run-level model choice (ADR 0020), and the per-step budget limits are the ones a full run would use.
3. **Record.** The test is an ordinary execution: hash-chained events (ADR 0007), artifacts, cost. Its
   run parameters record `stepTest: {step, source}`, where `source` is the recorded execution id with the
   reused artifact hashes, or `entered` for hand-typed values. Entered values are stored as artifacts so
   the record stays self-contained and verifiable.
4. **Separation.** Step test executions are listed apart from runs and excluded from run metrics,
   evaluation cohorts, and dataset exports, as recorded demos are (REQ-UI-27).
5. **Safety.** Mutating tool calls keep the approval checkpoint of a full run (ADR 0016). An AI step test
   spends real money; the action shows the model and the step's cost limit before it starts.

## Changes on 2026-12-27

M2.23 built the part the assistant needs. It differs from the decision above in this:

1. **Route.** `GET` and `POST /api/workflows/{id}/steps/{step}/test`, for saved workflows. `GET` starts nothing and says
   what the test will use: the run, the model or the tool, and the cost limit.
2. **Which run is the source.** The newest run of the workflow in which the steps before this one did the same thing as
   now, and finished. The version of the workflow may be another one. With "the same version", a step that was just
   corrected could never be tested, because correcting it makes a new version. The model of an earlier step may differ
   too: its result is still one this workflow produced.
3. **Paths not taken.** A step before it that the source run skipped does not refuse the test. The step reads what the
   others returned. Conditions on the way into the step do not stop it, because the person asked for this step.
4. **Record.** The snapshot of the test has the step, the source run, and the hash of each result it used. So an
   approval, a retry or a repeat of the test never runs the steps before it.
5. **Refused for now.** A step that runs only when another one fails, because its input is that failure.
6. **Not built.** Values typed by hand, choosing another source run, and **Test** in the settings of a step
   (REQ-UI-43). They stay in the backlog as UX1.3.

## Consequences

- A tool step can be checked in seconds and an AI step for the cost of one call, from the step settings.
- The engine gains one entry point over the existing precompleted-steps path; the scheduler, the event
  catalog, and the hash chain do not change.
- Run parameters gain an optional `stepTest` field; the execution list and metrics filter on it.
- A test that waits for an approval is not in the list of runs, so no notice appears for it. The conversation that
  started it shows it.
- Tests reuse recorded outputs, so a step can only be tested with real upstream data after one full run, or
  with values the person types. That is stated in the action, not hidden.
- Follow-up: REQ-CTRL-10 (service), REQ-UI-43 (action and output), and an engine test that a step test runs
  exactly one step and records its source.
