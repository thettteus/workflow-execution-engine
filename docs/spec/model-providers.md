# Spec — Model Providers

**Prefix:** `REQ-MODEL` · **Status:** STABLE (delivery M1.4; local models REQ-MODEL-06..07 in M2.20; steps without a model in M2.27) ·
**Principles:** PRIN-05, PRIN-07 · **Decisions:** ADR 0006, ADR 0020 · **Implementation:** `core/model/` (M1.4)

LLMs are an implementation detail. The engine talks to models through one provider-agnostic interface;
each provider is a thin, hand-rolled `net/http` client (official vendor SDKs rejected after audit —
ADR 0006, EXECUTION §1a). Vendor and transport types never leak past `core/model/<provider>/`.

### REQ-MODEL-01 — Provider-agnostic interface
The engine shall invoke models exclusively through a `Provider` interface — `Complete(ctx, messages,
params) → (Response, error)` — whose types carry no vendor- or transport-specific concepts; a registry
shall map a Worker's `provider` field to an implementation.
- **Rationale:** PRIN-07; swapping providers must never touch the engine.
- **Delivered by:** M1.4. **Verified by:** `core/model` `TestVendorTypesDoNotLeak` (import-boundary check: no
  `core/model/{openai,anthropic}` package imported outside itself and the single `core/model/providers`
  wiring site).

### REQ-MODEL-02 — OpenAI provider, hand-rolled, default
The engine shall provide an OpenAI `Provider` implemented on `net/http` against `POST
/v1/chat/completions`, reading `OPENAI_API_KEY`, returning token usage from the response body; OpenAI is
the **default provider** (cheaper).
- **Delivered by:** M1.4. **Verified by:** `openai.TestBaseURLOverrideTalksToStub`, `TestSendsBearerWhenKeyed`,
  `TestStatusMapping` (stubbed HTTP server).

### REQ-MODEL-03 — Anthropic provider, hand-rolled
The engine shall provide an Anthropic `Provider` implemented on `net/http` against `POST /v1/messages`
(headers `x-api-key`, `anthropic-version`), reading `ANTHROPIC_API_KEY`, returning token usage from the
response body.
- **Delivered by:** M1.4. **Verified by:** `anthropic.TestCompleteAgainstStub`, `TestStatusMapping`
  (stubbed HTTP server).

### REQ-MODEL-04 — Self-hosted models via configurable endpoint
The OpenAI provider shall accept a configurable base URL, so any OpenAI-compatible endpoint — Ollama, vLLM,
llama.cpp server — works as a provider with zero engine changes; the API key becomes optional when the
endpoint doesn't require one.
- **Rationale:** PRIN-05 + PRIN-07 — cheap/free local models for cheap nodes, paid APIs only where quality
  demands; ownership extends to the model layer. (Decision 2026-07-15: pulled into M1.4 from Phase 2.)
- **Delivered by:** M1.4. **Verified by:** `openai.TestBaseURLOverrideTalksToStub` (base-URL override,
  keyless, against a stub server); manual check against a local Ollama is optional, not CI.

### REQ-MODEL-05 — Transport errors map to engine retry classes
If a provider call fails with HTTP 429 or 5xx (or a timeout), then the provider shall classify the error
as **transient** so `core/engine/retry.go` owns backoff (honoring integer-seconds and HTTP-date
`Retry-After` when present); 4xx errors other than 429 are **fatal**. Provider clients shall expose timeout
controls, reject oversized successful responses instead of decoding partial output, and keep diagnostics
clear of request headers or secret values. If a hosted provider's key is missing and its base URL is the
public API root, the provider shall fail with a **fatal** error naming the environment variable (or, for a
connection with its own key variable, pointing at that variable), without sending a request.
- **Rationale:** one retry brain (REQ-RUNTIME-03) — providers never implement their own loops.
- **Delivered by:** M1.4; hardened by M2.4. **Verified by:** `openai.TestStatusMapping`,
  `anthropic.TestStatusMapping`, `openai.TestRetryAfterHTTPDate`, `anthropic.TestRetryAfterHTTPDate`,
  `openai.TestRateLimitDelayFromErrorMessage`,
  `openai.TestOversizedSuccessResponseIsRejectedAsPartialOutput`,
  `anthropic.TestOversizedSuccessResponseIsRejectedAsPartialOutput`,
  `openai.TestMissingKeyFailsBeforeAnyRequest`, `anthropic.TestMissingKeyFailsBeforeAnyRequest`,
  `openai.TestEmptyConnectionKeyDoesNotBlameOpenAIKey`; the engine
  maps provider classes in `WorkerExecutor` (`mapProviderError`).

### REQ-MODEL-06 — Local model connections
The service shall offer a keyless connection preset for local OpenAI-compatible model servers (MLX,
Ollama, llama.cpp server), and shall list the models a saved OpenAI-compatible connection serves, read from
its `/models` endpoint with the connection's own key, so a person can confirm the server answers and copy
a model id. The key shall never appear in the response.
- **Rationale:** PRIN-07 — a local model costs nothing per call; the person should not have to guess a base
  URL or a model id to try one.
- **Delivered by:** M2.20. **Verified by:** `server.TestConnectionModelsListsWithTheConnectionKey`, the local
  model case in `SettingsModal.test.tsx`, and the M2.20 proof against a local MLX server.

### REQ-MODEL-07 — Run-level model override
When a run names a model (a provider and a model id), every Worker node of that run shall call that model
instead of its declared model and cascade, keeping the Worker's other model parameters. The override shall
be recorded in the run's parameters and in the pinned Worker definitions, shall enter each node's cache
key, and shall apply again on resume and re-run. A run that names an unknown provider shall fail before any
node starts. Where the run says so (`keepStepModels`), only the steps that name no model shall call it.
- **Rationale:** any template runs on a local or another hosted model without editing it
  ([ADR 0020](../adr/0020-run-level-model-override.md)).
- **Delivered by:** M2.20. **Verified by:** `cmd.TestServeRecordsTheRunModelAndReappliesIt` (run and re-run
  call the chosen model, unknown provider refused), `cmd.TestRunModelFlagOverridesEveryWorker` (snapshot pins
  the model), and the M2.20 proof. Keeping the models of the steps: M2.27, `cmd.TestRunKeepsTheModelsThatStepsName`.

### REQ-MODEL-08 — Local model discovery
When asked to discover local models, the service shall list models from supported fixed local endpoints without sending
credentials. It shall list apart the models that help a search, by the kind that the server gives or else by their names.
A kind shall only order a list: any model can be chosen for any use.
- **Delivered by:** M2.21; the models of a search in M2.27.
- **Verified by:** `providers.TestDiscoverLocalListsModelsWithoutCredentials` and the MLX browser proof.

### REQ-MODEL-09 — A step without a model
The definition of an AI step may name no model. If a run has such a step and the person chose no model, then it shall not
start, and the message shall name the steps; the terminal shall also list the models that can be called now. WEE shall
never choose a model by itself. A resumed or repeated run shall use the model that the first one used.
- **Rationale:** [ADR 0036](../adr/0036-an-ai-step-may-leave-its-model-to-the-run.md). A model named only because the
  format asked for one is a choice that nobody made.
- **Delivered by:** M2.27. **Verified by:** `engine.TestARunNeedsAModelForEachStep`, `cmd.TestRunAsksForTheModelThatNoStepNames`,
  `cmd.TestServeRefusesARunWithoutItsModels`.
