# Workflow Execution Engine

[![Go CI](https://github.com/thettteus/workflow-execution-engine/actions/workflows/go.yml/badge.svg?branch=main)](https://github.com/thettteus/workflow-execution-engine/actions/workflows/go.yml) [![UI CI](https://github.com/thettteus/workflow-execution-engine/actions/workflows/ui.yml/badge.svg?branch=main)](https://github.com/thettteus/workflow-execution-engine/actions/workflows/ui.yml)

`wee` runs engineering workflows with local or hosted AI models. Start from a template or build a workflow from AI steps and tools. Set limits on tokens, cost, and duration, then inspect what each step used and produced.

[Run your first workflow](#run-your-first-workflow) · [Roadmap](docs/ROADMAP.md)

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
- ✓ **Evidence-based model selection** — review a model recommendation before making an explicit Worker change. [M2.14 proof using 19 PostHog PRs](examples/pr-review/proof/README.md)

### On the roadmap

- ○ **Versioned dataset curation and lineage (E1)** — review and deduplicate examples, freeze train/validation/test splits, and retain a manifest of their sources.
- ○ **Evidence-based routing (E2)** — compare policies using measured quality, coverage, latency, and cost, then propose a versioned routing change.
- ○ **Local specialization (E3, conditional)** — train a LoRA or QLoRA adapter if the curated dataset supports it, then evaluate on a held-out split.
- ○ **Adapter identity, serving, and promotion (E4)** — track the exact model and adapter in use and support explicit promotion and rollback.
- ○ **Categorized deterministic nodes (M2.17 / E5)** — group reusable nodes by integration, starting with GitHub branch observation, PR fetching, and issue fetching.
- ○ **Local node extensions (E5)** — register and discover custom nodes through the SDK as real workflows justify them.

[Glossary](docs/glossary.md) · [Evidence matrix](docs/EVIDENCE-MATRIX.md) · [Full roadmap](docs/ROADMAP.md)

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
- **Orchestrator** shows the workspace’s saved workflows, their next-run setup, recent runs, and pending approvals. **Run metrics** shows runs, tokens, and spend for the last seven days.
- **Prepare run** remembers the model you choose for a saved workflow. Click **Save setup** to keep the inputs as well without starting a run.
- **Arrange cards** lets you drag dashboard cards or move them with the arrow buttons. The browser remembers the order for this workspace.

## Four starter workflows

| Workflow | Input | Result |
| --- | --- | --- |
| [PR Review](examples/pr-review) | Public GitHub PR URL | Review verdict and findings |
| [Test Generator](examples/test-generator) | Public raw GitHub file URL | Test plan and test file |
| [Change Risk](examples/change-risk) | Public GitHub Compare API URL | Risk report and suggested actions |
| [Dependency Audit](examples/dependency-audit) | Manifest path relative to the workspace root | Dependency risk summary |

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
