# Local models

This guide is the maintained setup reference for local-model experiments. It intentionally uses the model
identifier returned by `wee models`; model names vary by server and quantization. For each evaluation,
record the exact candidate and reference identifiers in the saved report rather than relying on
friendly labels.

## Pick a model in Run

Start your local model server and load a model. Open a workflow, click **Run**, and choose a model. The list refreshes as servers become available. The choice is saved for that workflow in the browser and recorded with every run. Select **Use the models set on each AI step** to return to per-step settings.

Discovery uses the OpenAI-compatible endpoints below.

| Server | Port | CLI provider |
| --- | --- | --- |
| MLX or llama.cpp | 8080 | `local-mlx` |
| oMLX | 8000 | `local-omlx` |
| Ollama | 11434 | `local-ollama` |
| LM Studio | 1234 | `local-studio` |

For another address, choose **Connections → Add custom server** and enter the server's API URL, including `/v1` when the server uses it. In Docker, the server runs outside the container. Compose probes `host.docker.internal`; the model server must listen on an address the container can reach.

## Terminal and Go

```sh
wee models
WEE_WORKSPACE_ROOT="$PWD" wee run examples/dependency-audit/workflow.yaml -i manifestPath=go.mod --model local-ollama:qwen3:4b
```

Use an identifier returned by `wee models`. When resuming a CLI run that used an override, pass the same `--model` again. In Go, use `sdk.DiscoverLocalModels(ctx)` and `sdk.RunOptions.Model`.

## Get a useful result

- Try a small PR or file first. A 4B model can return a valid-looking report with false findings, especially with a long diff.
- A local server can report zero cost and still cross the token or duration budget. Click **Details → Budget** to adjust the limits for that workflow.
- The built-in local connections ask the server to skip the reasoning phase (`chat_template_kwargs: {"enable_thinking": false}`), so a reasoning model such as Qwen3 answers within the AI step's output token limit. An AI step can set `chat_template_kwargs` in its model params to change this. This has been checked on MLX only.
- If a reasoning model still returns an empty answer, its reasoning may have consumed the output token limit. Increase the AI step's output token limit or turn off reasoning on the model server.
