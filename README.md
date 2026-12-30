# Workflow Execution Engine

[![Go CI](https://github.com/thettteus/workflow-execution-engine/actions/workflows/go.yml/badge.svg?branch=main)](https://github.com/thettteus/workflow-execution-engine/actions/workflows/go.yml) [![UI CI](https://github.com/thettteus/workflow-execution-engine/actions/workflows/ui.yml/badge.svg?branch=main)](https://github.com/thettteus/workflow-execution-engine/actions/workflows/ui.yml)

**Describe it. Run it. Improve it.**

WEE is an open-source, local-first platform for creating, running, observing, evaluating, and improving engineering workflows.

A step is one job: a model that reads and decides, or a tool that runs a command, reads a file or calls an address. WEE
runs the steps in order, holds each one to its limits, asks you before anything is changed, and keeps a record you can
open later. It works with a model on your own computer or with your own key.

[Try it in the browser](#try-it-in-the-browser) · [Run your first workflow](#run-your-first-workflow) · [Templates](#templates) · [Roadmap](docs/ROADMAP.md)

![Three AI steps solved the same problem, a fourth compared them, and the run waits for a person to approve the file it wants to save](docs/images/wee-approval.png)

*[Three Ways](examples/three-ways), run with a 4-billion-parameter model on a laptop. It stops before it writes the file.*

## Three ways to make a workflow

They all make the same file, so you can start in one and go on in another.

### Say it

Write one sentence. A model drafts the steps, their instructions and their limits, and you read the draft on the canvas
before you save it. Nothing runs. This one took 19 seconds with the same small model.

![The assistant drafted three steps from one sentence: read an issue, classify it, save the label](docs/images/wee-say.png)

### Draw it

Pick what happens next from a list, and connect the steps. Each AI step says what it reads, so you know what goes to the
model.

![The list of steps to add, open at the end of the Deep Research workflow](docs/images/wee-draw.png)

### Write it

A workflow is a YAML file. Keep it in Git and run it in a terminal, or build the same thing with the
[Go SDK](docs/sdk-reference.md).

```yaml
id: first-review
version: 1.0.0
inputs:
  - name: change
    default: changes/discount.diff
nodes:
  - id: read-change
    tool:
      toolName: filesystem
      input: { op: read, path: "${input:change}" }
  - id: review
    worker: code-reviewer@1.0.0   # the AI step: its instructions, rules and answer format
edges:
  - { from: read-change, to: review }
budget: { maxCostUsd: 0.03, maxTokens: 20000, maxDurationMs: 180000, maxRetriesPerNode: 1 }
```

## Templates

Choose **Browse templates** in the app. These four come with an example, so you can run them as they are.

| Workflow | What it does | How it checks itself |
| --- | --- | --- |
| [Ask Your Docs](examples/ask-your-docs) | Answers a question from a folder of documents, with the file and its lines | Another AI step looks for each fact in the passages |
| [Deep Research](examples/deep-research) | Answers a question from published papers | It searches for papers that disagree, and a reviewer removes what the abstracts do not support |
| [API Security Review](examples/api-security-review) | Finds access and data flaws in the description of an API and in recorded requests. It sends nothing to the API | Another AI step compares each finding with what the API allows |
| [Three Ways](examples/three-ways) | Solves a problem three times and compares the solutions by your criteria | The three do not see each other, and you approve, edit or send back the decision |

They are built with the same four ideas, which you can use in your own:

1. **A script does what needs no model.** Search, scans and tests give the same answer every time, for free.
2. **The step that made something does not judge it.** The judge reads the evidence again and is told to doubt.
3. **Each step reads only what it needs.** That costs less, and one opinion does not lean on another.
4. **A person decides on each change.** You see the exact command or file first.

A small model can run all four, but it gets some of them wrong. Each guide says what happened when we tried.

Smaller ones that only read: [First Review](examples/first-review) of a change that comes with it,
[PR Review](examples/pr-review), [Change Risk](examples/change-risk) of a GitHub comparison, and
[Issue Triage](examples/issue-triage). Under **Advanced**, [PR Review Autofix](examples/pr-review-autofix/README.md#try-it-in-the-browser)
proposes a fix for one Go file. [All examples](examples/README.md)

## Try it in the browser

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/thettteus/workflow-execution-engine?quickstart=1)

This opens WEE in a temporary computer of your own GitHub account, with nothing to install. Personal accounts have
[free hours every month](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces), and this uses yours,
so delete it when you finish. The first start takes a few minutes. If no page opens then, choose **WEE** in the **Ports** tab.

- **Without a model:** choose **Watch a recorded run** to see a real run step by step.
- **With a model key:** open **First Review**, click **Run**, choose a model, then follow [its short guide](examples/first-review/README.md)
  to make it fail, correct it and compare the runs. It publishes nothing.

Keep the port private, as it is at the start. WEE has no login, so a public port gives anyone your runs and your key's credit.

## Run your first workflow

From the repository root, start the web app.

```sh
docker compose up --build
```

1. Open the app at [localhost:7676](http://localhost:7676).
2. In the **Editor**, choose **Browse templates** and open **Three Ways**. This saves a copy to your workspace.
3. Click **Run**. It comes with a problem to solve, or you can write your own.
4. Under **Models**, choose one that runs on your computer, or a hosted one after you add its key in the same list. For another server, use **Settings → Model providers**. Click **Run**, read the three ways, then approve the decision or send it back with a note.

For local inference, start your model server and load a model before opening **Run**. Available models refresh automatically. [Local model setup](docs/local-models.md)

## Editor and Orchestrator

- **Editor** opens first and restores your open tabs. Changes to saved workflows are written automatically. Open **Details** to edit the workflow budget or select an AI step to change its model.
- **Orchestrator** shows the workspace’s saved workflows, their next-run setup, recent runs, and pending approvals. **Run metrics** follows the last 30 finished runs from workflow to result and failure reason, by number of runs, AI spend, or working time. Below are the spend and time of each run and the results of each workflow. Select a workflow to narrow the numbers, or a bar to open its run.
- **Prepare run** shows every model that the run calls and where it runs. No template chooses one for you. It remembers your choice for a saved workflow. Click **Save setup** to keep the inputs as well without starting a run.
- **Arrange cards** lets you drag dashboard cards or move them with the arrow buttons. The browser remembers the order for this workspace.

## What works today

- **Workflow orchestration** — build and run workflows with AI steps and deterministic tools from the Editor, CLI, or Go SDK.
- **Local and hosted models** — select an installed model or connect a hosted provider for the same workflow.
- **Guardrails and approvals** — validate outputs against a contract, cap tokens, cost, and duration, and require approval for sensitive steps.
- **Observability and replay** — inspect step inputs, outputs, latency, and spend, then verify the recorded event chain.
- **Model cascade and read-only watches** — configure escalation between model tiers and trigger workflows from GitHub PR or branch changes.
- **Counterfactual evaluation** — compare candidate models on the same recorded inputs with contract pass rates, agreement intervals, latency, and cost.
- **Ground truth and dataset export** — save independent verdicts and reasons, trace them to source runs, and export labeled reports or routing examples as JSONL.
- **Evidence-based model selection** — review a model recommendation before making an explicit Worker change. [M2.14 proof using 19 public PRs](examples/pr-review/proof/README.md)
- **[Go SDK](docs/sdk-reference.md) (DX1)** — depend on the published module, `v0.1.0`, and run the same workflow from Go, the CLI, or the Editor.
- **[AI Workflow Builder](docs/cli-reference.md#wee-draft-description) (A1)** — describe a workflow with a hosted or local model, review the checked draft and its changes, then save it. Drafting never runs it or grants access.
- **[Versioned datasets and lineage](docs/cli-reference.md#wee-dataset) (E1)** — review and deduplicate examples, freeze train/validation/test splits, and retain a manifest of their sources.
- **[GitHub Issue Triage](examples/issue-triage) (M2.17)** — classify real issues and measure results against maintainers' labels. The best of three local models agrees on 62%, so a person still decides. [Baseline](examples/issue-triage/experiment/README.md)

### On the roadmap

- **QLoRA experiment and serving (E3, E4)** — compare a small quantized model with and without an adapter on unseen issues. If viable, serve it with explicit promotion and rollback.
- **Official account connections and API (A2)** — support provider-authorized access where available and document the shared API.
- **Model Context Protocol (A3)** — expose WEE as a server and use explicitly configured tools as a client.
- **Evidence-based routing and custom nodes (E2, E5)** — test fallback policies and support local extensions justified by real workflows.

[Glossary](docs/glossary.md) · [Evidence matrix](docs/EVIDENCE-MATRIX.md) · [Full roadmap](docs/ROADMAP.md)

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
