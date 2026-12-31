# ADR 0036: An AI step may leave its model to the run

- **Status:** Accepted
- **Date:** 2026-12-30 (accepted by the project owner the same day)
- **Extends:** [ADR 0020](0020-run-level-model-override.md)

## Context

Every AI step had to name a model. So each template named one, which most people who open it do not have, and the app
chose a first model for the assistant and for new steps. [ADR 0020](0020-run-level-model-override.md) lets a run replace
them all, but the file and the canvas still showed a model that nobody in front of them had chosen.

A name in the file is right when the author means that model: a cascade that starts cheap, a judge that must not be the
model it judges. It is wrong as a value put there because the format asked for one.

Options:

1. **Keep a required model and hide it.** The screens would show what the run uses, and the file would still say another.
2. **A default model in Settings.** The same workflow would run on another model on another computer, with nothing in the
   workflow or in the run to say that somebody chose it.
3. **Let a step name none, and ask when it runs.**

## Decision

**`model` is optional in the definition of an AI step. A step without one runs on the model that the person chooses for
the run. WEE never chooses one.**

1. **The definition.** A step may have no `model`, or one with only `params`, such as the temperature, which apply to the
   model of the run. `provider` and `model` go together. A `cascade` needs a first model.
2. **The run.** A run with a step that has no model, and no model chosen, does not start. It names those steps. In the
   terminal, the message has the `--model` options that can be called now.
3. **Steps that do name one.** The model of a run still replaces every one, as in ADR 0020. With `keepStepModels`
   (`--keep-step-models`), it is used only by the steps that name none. When a workflow has both kinds, **Run** starts with
   the models of the steps kept, and the person can change it.
4. **The record.** The choice is in the parameters of the run, and the definition kept with the run has the model that
   each step called, as in ADR 0020. Resume and replay use it.
5. **What is remembered.** The app keeps the last model that the person chose, and shows it as the choice when the next
   **Run** opens, if it can be called. The terminal remembers nothing.
6. **No model is written in WEE.** The templates name none, except where the models are the subject: PR Review shows a
   cascade. Every list comes from the servers and the providers. The assistant asks for a model the first time, and its
   new steps name none unless the description does.

## Consequences

- A template runs on what the person has, without a wrong name to notice and replace.
- The first run of a template asks one more thing. That is the point: it is a choice about cost, quality and where the
  text goes.
- A program that reads definitions finds steps without a model. The schema says so, and a definition that has one is as
  valid as before, with the same hash.
- What a template needs from a model, such as following a schema, is said in its guide and measured there, with the names
  of the models that were tried.
