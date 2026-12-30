# ADR 0020: Run-level model override

- **Status:** Accepted
- **Date:** 2026-12-05
- **Extended by:** [ADR 0036](0036-an-ai-step-may-leave-its-model-to-the-run.md): a step may name no model, and a run can
  keep the ones that steps name

## Context

Every Worker names its model (`model.provider`, `model.model`, optional `cascade`). The shipped templates
name hosted OpenAI models. A person with a local model server (MLX, Ollama, llama.cpp) can already reach it
through an OpenAI-compatible connection (REQ-MODEL-04, REQ-CONN-02), but to run a template on it they have
to edit the YAML of every Worker, which also changes the definitions the library versions.

Options considered:

1. **Edit the Worker files.** Works today, but it is per Worker, it forks the template, and the person has to
   know which files to touch.
2. **Use the workflow's `defaults.model`.** The field exists in the schema but no code applies it, and it
   lives in the definition, so choosing a model would still mean editing and versioning the workflow.
3. **A scheduler option.** `RunOptions` would carry the model and the Worker executor would swap it per
   node. The engine would learn a concept that only the people starting a run care about, and resume would
   need the option rebuilt from the snapshot.
4. **An assembly-time override.** The run request names a model; the assembly hands the Worker executor a
   Worker source that returns each Worker with that model. The engine is unchanged.

## Decision

We will let a run name one model that every Worker node of that run calls instead of its declared model,
applied when the run is assembled (option 4).

1. **Shape.** The override is `{provider, model}`. It replaces the Worker's provider, model, and cascade.
   The Worker's other model parameters (temperature, token limits, passthrough keys) stay, because they
   describe the call rather than the model.
2. **Where it enters.** `POST /api/run` accepts `model`, `wee run` accepts `--model provider:model` (split at
   the first colon, so ids such as `qwen3:4b` survive). An unknown provider fails the run before it starts.
3. **Record.** The override is written to the run's parameters, so resume and re-run apply it again. The
   pinned Worker definitions in the snapshot show the model that actually ran. The pinned definition hashes
   stay the hashes of the files, which identify the definitions the run started from.
4. **Cache.** The cache key already includes the Worker's model, so a run on another model never reuses an
   output produced by the declared one.

## Consequences

- Any template runs on a local or a different hosted model without editing it.
- Cascades are off for an overridden run: the tiers name other providers, and the person asked for one model.
- The snapshot's pinned Worker can differ from the file with the same hash. Replay and the Inspector read
  the pinned Worker, so they show the model that ran; the run parameters say why.
- The engine, the event catalog, and the definition schemas do not change.
