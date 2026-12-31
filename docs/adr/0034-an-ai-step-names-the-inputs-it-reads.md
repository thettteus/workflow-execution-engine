# ADR 0034: An AI step names the inputs it reads

- **Status:** Accepted (2026-12-30)
- **Date:** 2026-12-28
- **Extends:** [ADR 0011](0011-workflow-level-inputs.md), where only tool steps read the inputs of a run

## Context

A person gives a run its inputs, such as a pull request or a question. A tool step reads one with `${input:NAME}`. An AI
step reads only the results of the steps connected before it, so a question never reaches the model unless a tool step
repeats it first. A workflow that starts from a question, a problem or a set of criteria cannot be written today without
a step that does nothing.

What an AI step reads is declared in its context policy, and recorded ([context policies](../spec/context-policies.md)).
Whatever is added has to keep both.

Options:

1. **Send every input to every AI step.** No new field. A step would read things nobody chose, and every workflow that
   exists would send more to the model than it does now.
2. **`${input:NAME}` in the text of an AI step.** It mixes what the person wrote in a run with the instructions of the
   step, and a definition is versioned apart from the workflow that uses it.
3. **Name them in the context policy.** The same place that says which results the step reads.

## Decision

**The context policy lists the inputs an AI step reads, in `params.inputs`. No input reaches a model without it.**

```yaml
- id: answer
  worker: answer-question@1.0.0
  contextPolicy:
    mode: artifacts
    params:
      artifacts: [find-passages]
      inputs: [question]
```

1. It works with every mode, `none` included: such a step reads the inputs and no result.
2. The input goes in the message with what the step reads, after the results and with its name: after a long document, a
   small model answers a question better when it comes last. It is never part of the instructions.
3. A name the workflow does not declare fails the validation. An input with no value stops the step before the call.
4. The text is stored and its hash joins what the step saw, so the record, an evaluation and a dataset can open it.
5. A definition can list inputs too. The policy of the step replaces it, as it does today.

## Consequences

- Workflows that do not use the field keep their hash and send what they sent before.
- What a person writes in an input goes to the provider of the model. The editor shows it in **Reads**.
- An input is stored as text in the workspace. It already was, in the record of the run.
- A long input costs tokens in each step that names it.
- An older version of WEE refuses a workflow with the field.
