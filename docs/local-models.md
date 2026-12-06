# Local models

`wee` talks to any server that serves the OpenAI-compatible `/v1/chat/completions` API, so a model running
on your own machine works like a hosted one: no API key, no per-call cost. This guide covers MLX, Ollama, and the
llama.cpp server. The requirements are REQ-MODEL-06..07, REQ-CLI-06, and REQ-UI-32..33; the run-level model
choice is [ADR 0020](adr/0020-run-level-model-override.md).

## 1. Start a model server

Pick one. Each serves an OpenAI-compatible API under `/v1`.

| Server | Start it | Base URL | Model ids look like |
|---|---|---|---|
| MLX (Apple silicon) | `mlx_lm.server --model mlx-community/Qwen3-4B-4bit` | `http://127.0.0.1:8080/v1` | `mlx-community/Qwen3-4B-4bit` |
| Ollama | `ollama serve`, then `ollama pull qwen3:4b` | `http://127.0.0.1:11434/v1` | `qwen3:4b` |
| llama.cpp | `llama-server -m model.gguf --port 8080` | `http://127.0.0.1:8080/v1` | the name the server lists |

## 2. Add the connection

In **Settings > Connections > Model providers**, choose **Local model**. It is keyless and points at
`http://127.0.0.1:8080/v1`; change the base URL for Ollama or another port. Its id (`local`) is the provider
name Workers and runs use. Save the settings, then press **Check server**: it lists the models the server
serves, or says why it could not reach it.

When `wee` runs in Docker (the Compose setup in [self-hosted.md](self-hosted.md)), `127.0.0.1` is the
container itself. Use `http://host.docker.internal:8080/v1` instead. Docker Desktop resolves that name; on
Linux, add `extra_hosts: ["host.docker.internal:host-gateway"]` to the service.

The connection is stored in the workspace settings, and `wee serve` and `wee run` both read it.

## 3. Run on the local model

**Any template, without editing it.** With a local model connection saved, **Run** opens the run dialog.
Under **Model**, choose the connection and a model from the server's list (or type its id). Every Worker of
that run calls the model you chose instead of the one it declares; its other parameters (temperature, token
limits) stay. Resume, retry, and re-run of that execution use the same model.

From the terminal:

```sh
wee run examples/dependency-audit/workflow.yaml --input manifestPath=go.mod \
  --model local:mlx-community/Qwen3-4B-4bit
```

`--model` takes `provider:model` and splits at the first colon, so `--model ollama:qwen3:4b` works. To resume
such a run, pass the same `--model` again; a resume without it is refused when the Workers now declare a
different model, so it never switches models silently.

**A Worker that always uses the local model.** In the Worker editor, choose **Local model** as the provider
and a model from the server's list, then save; the canvas node shows the model. In YAML, name the
connection in the Worker:

```yaml
model:
  provider: local
  model: mlx-community/Qwen3-4B-4bit
  params:
    max_tokens: 700
```

## Models that reason before answering

Qwen3 and other reasoning models write a hidden reasoning section before the answer, and it counts against
`max_tokens`. When the limit runs out first, the answer is empty and the node fails its Contract with
`output is not valid JSON: EOF`. Either turn the reasoning off or give the Worker more tokens:

- MLX, for every request: `mlx_lm.server --model <model> --chat-template-args '{"enable_thinking": false}'`. <!-- vocab-allow: MLX's flag name -->
- MLX, for one Worker: add `chat_template_kwargs: {enable_thinking: false}` under its `model.params`; `wee`
  passes unknown parameters to the server as they are.
- Any server: raise the Worker's `max_tokens`.

## Long inputs

A local model reads its whole input before the first word of the answer. On a laptop a 30,000-token input
(a large pull request diff, for example) takes about a minute, so `wee` waits up to ten minutes for an
OpenAI-compatible endpoint instead of the 60 seconds it allows a hosted one. The run's `maxDurationMs`
budget still applies.

RAM is the harder limit. A 4B model on a 16 GB Mac can run out of GPU RAM on an input that size; MLX then
stops generating and answers no further requests until it is restarted. Keep the inputs small (a small
pull request), or use a smaller model or a machine with more RAM.

## Cost and budgets

A model without a price in `wee`'s pricing table is recorded at zero cost, so local runs report `$0.0000`.
Token budgets (`maxTokens`) still apply: they count the tokens the server reports.
