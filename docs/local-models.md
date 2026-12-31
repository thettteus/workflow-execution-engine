# Local models

This guide is the maintained setup reference for local-model experiments. It intentionally uses the model
identifier returned by `wee models`; model names vary by server and quantization. For each evaluation,
record the exact candidate and reference identifiers in the saved report rather than relying on
friendly labels.

## Pick a model in Run

Start your local model server and load a model. Open a workflow, click **Run**, and choose a model under **Models**. The list has what your servers and providers answer now, and **Refresh** asks again. WEE never chooses for you: a workflow whose steps name no model waits for your choice. It is kept for that workflow in the browser, is where the next workflow starts, and is recorded with every run.

- When some steps name a model of their own, **Keep the models that steps name** says whether the run respects them.
- To fix a model for one step, open the step and choose it under **Model**. **Chosen in Run** goes back.
- If the server of a model is off, **Run** waits and says which model is missing.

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

Use an identifier returned by `wee models`. Without `--model`, a workflow whose steps name no model does not start, and lists the ones you can choose. With `--keep-step-models`, the steps that name a model keep it. A resume goes on with the models of its run; pass `--model` again only if the run replaced models that steps name. In Go, use `sdk.DiscoverLocalModels(ctx)` and `sdk.RunOptions.Model`.

## One server for Ask Your Docs

[Ask Your Docs](../examples/ask-your-docs) can use three models: one for the AI steps and two small ones for the search. **Search by meaning** (an *embedding* model) finds text that says the same in other words. **Best passages first** (a *reranker*) reads what was found and puts it in order. Each one is optional. A search calls only models on your computer, because every document goes to them.

On a Mac, [oMLX](https://omlx.ai/) serves the three at once. Put one folder for each model in `~/.omlx/models`, then start it with a limit of memory:

```sh
omlx serve --memory-guard-gb 5.2 --max-concurrent-requests 2
wee models
```

This is what we measured on a MacBook with an M5 and 16 GB, all in 4 bits:

| Model | Used for | On disk |
| --- | --- | --- |
| `Qwen3-4B-4bit` | the AI steps | 2.1 GB |
| `Qwen3-Embedding-0.6B-4bit-DWQ` | Search by meaning | 0.3 GB |
| `Qwen3-Reranker-4B-4bit` | Best passages first | 2.1 GB |

The three together took 5.0 GB of memory at most, and an answer about 40 seconds. `Qwen3-Reranker-0.6B-4bit` takes less memory and is faster, and the right passage came first less often: 15 times of 40, against 22. Without the two models of the search it goes by words, and gave the right passage for 20 of 40 questions, against 34 with both (the small reranker).

Choose them in **Run**, or in the terminal:

```sh
wee run examples/ask-your-docs/workflow.yaml \
  --model local-omlx:Qwen3-4B-4bit \
  -i embedding=local-omlx:Qwen3-Embedding-0.6B-4bit-DWQ \
  -i reranker=local-omlx:Qwen3-Reranker-4B-4bit
```

- The first search of a folder sends every passage to the embedding model. The next ones send only what changed.
- Some embedding models want a sentence before the question. It is in the search step, under **Text before the question**. The one in Ask Your Docs is for Qwen3-Embedding. Change it for another model, or remove it.
- When the search is done, the result of the step says which models it called, how long they took, and why each passage is there.
- Other servers: Ollama and LM Studio have embeddings and no reranker. llama.cpp has both. We have not measured this template with them.

Stop the server when you finish: it keeps the models in memory.

## Get a useful result

- Try a small PR or file first. A 4B model can return a valid-looking report with false findings, especially with a long diff.
- A local server can report zero cost and still cross the token or duration budget. Click **Details → Budget** to adjust the limits for that workflow.
- The built-in local connections ask the server to skip the reasoning phase (`chat_template_kwargs: {"enable_thinking": false}`), so a reasoning model such as Qwen3 answers within the AI step's output token limit. An AI step can set `chat_template_kwargs` in its model params to change this. This has been checked on MLX only.
- If a reasoning model still returns an empty answer, its reasoning may have consumed the output token limit. Increase the AI step's output token limit or turn off reasoning on the model server.
