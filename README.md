# Workflow Execution Engine

[![Go CI](https://github.com/thettteus/workflow-execution-engine/actions/workflows/go.yml/badge.svg?branch=main)](https://github.com/thettteus/workflow-execution-engine/actions/workflows/go.yml) [![UI CI](https://github.com/thettteus/workflow-execution-engine/actions/workflows/ui.yml/badge.svg?branch=main)](https://github.com/thettteus/workflow-execution-engine/actions/workflows/ui.yml)

**Describe it. Run it. Improve it.**

WEE is an open-source, local-first platform for creating, running, observing, evaluating, and improving engineering workflows.

**Workflows are software.** Version the graph, inspect the trace and test a change against reviewed examples.

Today you can use local or hosted models. Start from a template or build a workflow from AI steps and tools. Set limits on tokens, cost, and duration, then inspect what each step used and produced.

[Try it in the browser](#try-it-in-the-browser) · [Run your first workflow](#run-your-first-workflow) · [Roadmap](docs/ROADMAP.md)

![The wee editor home: start a workflow from a template or add a first step](docs/images/wee-home.png)

## Concepts and features

**✓ Delivered** · **○ Planned**

### Available today

- ✓ **Workflow orchestration** — build and run workflows with AI steps and deterministic tools from the Editor, CLI, or Go SDK.
- ✓ **Local and hosted models** — select an installed model or connect a hosted provider for the same workflow.
- ✓ **Guardrails and approvals** — validate outputs against a contract, cap tokens, cost, and duration, and require approval for sensitive steps.
- ✓ **Observability and replay** — inspect step inputs, outputs, latency, and spend, then verify the recorded event chain.
- ✓ **Model cascade and read-only watches** — configure escalation between model tiers and trigger workflows from GitHub PR or branch changes.
- ✓ **Counterfactual evaluation** — compare candidate models on the same recorded inputs with contract pass rates, agreement intervals, latency, and cost.
- ✓ **Ground truth and dataset export** — save independent verdicts and reasons, trace them to source runs, and export labeled reports or routing examples as JSONL.
- ✓ **Evidence-based model selection** — review a model recommendation before making an explicit Worker change. [M2.14 proof using 19 public PRs](examples/pr-review/proof/README.md)
- ✓ **[Go SDK](docs/sdk-reference.md) (DX1)** — depend on the published module, `v0.1.0`, and run the same workflow from Go, the CLI, or the Editor.
- ✓ **[AI Workflow Builder](docs/cli-reference.md#wee-draft-description) (A1)** — describe a workflow with a hosted or local model, review the checked draft and its changes, then save it. Drafting never runs it or grants access.
- ✓ **[Versioned datasets and lineage](docs/cli-reference.md#wee-dataset) (E1)** — review and deduplicate examples, freeze train/validation/test splits, and retain a manifest of their sources.
- ✓ **[GitHub Issue Triage](examples/issue-triage) (M2.17)** — classify real issues and measure results against maintainers' labels. The best of three local models agrees on 62%, so a person still decides. [Baseline](examples/issue-triage/experiment/README.md)

### On the roadmap

- ○ **QLoRA experiment and serving (E3, E4)** — compare a small quantized model with and without an adapter on unseen issues. If viable, serve it with explicit promotion and rollback.
- ○ **Official account connections and API (A2)** — support provider-authorized access where available and document the shared API.
- ○ **Model Context Protocol (A3)** — expose WEE as a server and use explicitly configured tools as a client.
- ○ **Evidence-based routing and custom nodes (E2, E5)** — test fallback policies and support local extensions justified by real workflows.

[Glossary](docs/glossary.md) · [Evidence matrix](docs/EVIDENCE-MATRIX.md) · [Full roadmap](docs/ROADMAP.md)

## Try it in the browser

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/thettteus/workflow-execution-engine?quickstart=1)

This opens WEE in a temporary computer of your own GitHub account, with nothing to install. Personal accounts have
[free hours every month](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces), and this uses yours,
so delete it when you finish. The first start takes a few minutes. If no page opens then, choose **WEE** in the **Ports** tab.

- **Without a model:** choose **Watch a recorded run** to see a real run step by step.
- **With a model key:** open **First Review**, click **Run**, then follow [its short guide](examples/first-review/README.md)
  to make it fail, correct it and compare the runs. It publishes nothing.

Keep the port private, as it is at the start. WEE has no login, so a public port gives anyone your runs and your key's credit.

## Run your first workflow

From the repository root, start the web app.

```sh
docker compose up --build
```

1. Open the app at [localhost:7676](http://localhost:7676).
2. In the **Editor**, choose **Browse templates** and open **PR Review**. This saves a copy to your workspace.
3. Click **Run** and paste the URL of a small public GitHub pull request.
4. Choose a detected local model, or use **Manage connections** to add a hosted provider or custom server. Click **Run**, then select the review step to read the findings.

For local inference, start your model server and load a model before opening **Run**. Available models refresh automatically. [Local model setup](docs/local-models.md)

## Editor and Orchestrator

- **Editor** opens first and restores your open tabs. Changes to saved workflows are written automatically. Open **Details** to edit the workflow budget or select an AI step to change its model.
- **Orchestrator** shows the workspace’s saved workflows, their next-run setup, recent runs, and pending approvals. **Run metrics** follows the last 30 finished runs from workflow to result and failure reason, by number of runs, AI spend, or working time. Below are the spend and time of each run and the results of each workflow. Select a workflow to narrow the numbers, or a bar to open its run.
- **Prepare run** remembers the model you choose for a saved workflow. Click **Save setup** to keep the inputs as well without starting a run.
- **Arrange cards** lets you drag dashboard cards or move them with the arrow buttons. The browser remembers the order for this workspace.

## Four starter workflows

| Workflow | Input | Result |
| --- | --- | --- |
| [First Review](examples/first-review) | None: it comes with a small change | Review findings and a comment |
| [PR Review](examples/pr-review) | Public GitHub PR URL | Review verdict and findings |
| [Change Risk](examples/change-risk) | Public GitHub Compare API URL | Risk report and suggested actions |
| [Issue Triage](examples/issue-triage) | Public GitHub issue URL | One type: bug, feature, docs, or other |

[Test Generator](examples/test-generator) and [Dependency Audit](examples/dependency-audit) run from the CLI.

For smaller models, start with a short diff or a single file. Check findings against the source before acting on them.

**PR Review Autofix** lives under **Browse templates → Advanced**. It reviews a PR and proposes a change to one Go file. Applying the fix and publishing it to GitHub require approval. [Autofix setup](examples/pr-review-autofix/README.md#try-it-in-the-browser)

## Use the terminal

Build with Go 1.23 or newer. The demo runs locally without credentials.

```sh
go build -o wee ./cli
./wee cli
```

For a model-backed run, list installed models and copy one of the printed identifiers. This example uses `qwen3:4b` from Ollama.

```sh
./wee models
WEE_WORKSPACE_ROOT="$PWD" ./wee run examples/dependency-audit/workflow.yaml \
  -i manifestPath=go.mod --model local-ollama:qwen3:4b
```

[CLI reference](docs/cli-reference.md)

## Compare models safely

The routing path is: record a Worker run, evaluate candidate models on the same
inputs, review independent labels when available, and make only an explicit
versioned change. See [model routing and evaluation](docs/concepts/routing.md)
for cascades, scorecards, dataset export, labeled reports, and read-only
watchers.

## Build workflows in Go

Build a workflow with `sdk.New`, add AI and tool steps with `.AIStep` and `.Tool`, then run it from your Go program. In YAML, a `worker:` reference identifies the configuration for an AI step. Start with [the runnable issue-triage example](examples/sdk-external), which covers inputs, typed results, approvals, and replay without API keys. [Go SDK guide](docs/sdk-reference.md)

## Documentation

[What is wee](docs/overview.md) · [Roadmap](docs/ROADMAP.md) · [Full product plan](docs/PRODUCT-PLAN.md) · [Evidence matrix](docs/EVIDENCE-MATRIX.md) · [Self-hosting](docs/self-hosted.md) · [Example run](docs/CASE-STUDY.md) · [How it works](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

[Apache 2.0](LICENSE)
