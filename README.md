# Workflow Execution Engine

[![Go CI](https://github.com/thettteus/workflow-execution-engine/actions/workflows/go.yml/badge.svg?branch=main)](https://github.com/thettteus/workflow-execution-engine/actions/workflows/go.yml) [![UI CI](https://github.com/thettteus/workflow-execution-engine/actions/workflows/ui.yml/badge.svg?branch=main)](https://github.com/thettteus/workflow-execution-engine/actions/workflows/ui.yml)

`wee` runs repeatable engineering workflows. Combine AI steps with tools, set token and cost limits, and inspect what each step used and produced. Run with a local model or a hosted provider.

## Run a workflow in the browser

```sh
docker compose up --build
```

1. Open [localhost:7676](http://localhost:7676). In the **Editor**, choose **Browse templates** and open **PR Review**.
2. Click **Run** and paste a public GitHub pull request URL.
3. Pick a detected model and click **Run**. If you use a hosted or custom model server, add it under **Connections** in the same dialog.
4. Open the review step to read its findings. The run tab keeps its timeline and result.

Start and load a model in your local server before step 3. Available models refresh automatically, and `wee` remembers your selection for the next run. Use **Details → AI step settings** to set a model on an individual step. [Local model setup](docs/local-models.md)

Open **Orchestrator** for saved workflows, run and approval activity, and seven days of run, token, and spend totals. **Arrange cards** lets you drag the dashboard cards or move them with the arrow buttons. The browser remembers the layout and your open editor tabs. Use **Prepare run → Save setup** to save the model and inputs without starting a run.

## Four starter workflows

| Workflow | Input | Result |
| --- | --- | --- |
| [PR Review](examples/pr-review) | Public GitHub PR URL | A verdict and up to five findings |
| [Test Generator](examples/test-generator) | Public source file URL | A test plan and test file |
| [Change Risk](examples/change-risk) | Public GitHub comparison URL | A risk report with findings and actions |
| [Dependency Audit](examples/dependency-audit) | A manifest in your workspace | A dependency risk summary |

Small local models can miss issues on long inputs. Start with a small PR or file and verify findings against the source before acting on them.

Under **Templates → Advanced**, [PR Review Autofix](examples/pr-review-autofix) reviews a PR and proposes a Go fix. It pauses for approval before changing a checkout or publishing to GitHub.

## Use the terminal

```sh
go build -o wee ./cli
./wee cli
./wee models
```

`wee cli` runs an example without credentials. Use a model identifier printed by `wee models` for a real run. The command below uses `qwen3:4b` from Ollama.

```sh
WEE_WORKSPACE_ROOT="$PWD" ./wee run examples/dependency-audit/workflow.yaml \
  -i manifestPath=go.mod --model local-ollama:qwen3:4b
```

[CLI reference](docs/cli-reference.md)

## Use Go

`sdk.New(...).AIStep(...)` adds an AI step to a workflow. Pass `sdk.RunOptions{Model: &sdk.ModelChoice{Provider: "...", ID: "..."}}` to choose one model for the run. Existing YAML uses a `worker:` reference for AI steps. [Go SDK quickstart](docs/sdk-reference.md)

## Documentation

[Quickstart](docs/quickstart.md) · [Self-hosting](docs/self-hosted.md) · [Example run](docs/CASE-STUDY.md) · [How it works](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

[Apache 2.0](LICENSE)
