# What is wee

**Describe it. Run it. Improve it.**

WEE is an open-source, local-first platform for creating, running, observing, evaluating, and improving engineering workflows.

Today, wee runs engineering workflows with local or hosted AI models and keeps a record of every run. A workflow
chains AI steps and tools: for example, fetch a pull request, review it with a model, and write up the
findings. You set limits on cost, tokens, and time, and you can read what each step used and produced
after the run.

## What a workflow is made of

- **AI step**: calls a model with an objective and returns output in a declared shape. In workflow files,
  the `worker:` field points to the step's versioned definition.
- **Tool step**: a fixed action that runs a terminal command, calls an HTTP endpoint, reads or writes
  files, or uses git. Tools work inside the workspace root and reach only the commands and hosts the
  workflow allows.
- **Inputs**: values a run asks for, such as a pull request URL.
- **Limits**: the most a run may spend in cost, tokens, and time. The runtime checks budgets between calls. Actual usage can exceed an estimate.

## What happens when it runs

Each step starts when the steps it depends on finish, and steps that do not depend on each other run in
parallel. A step whose definition and inputs have not changed reuses its recorded output instead of
calling the model again.

Every event goes into an append-only log chained by hashes, so a run can be audited later or run again to
see whether the result changes. A step that changes files or publishes to GitHub waits for your approval, and
you can let that approval stand for the next runs.

## Three ways to work

- **This app**: start from a template, edit steps on the canvas, run, and read each step's output. The
  Orchestrator shows saved workflows, recent runs, and approvals waiting for you.
- **The terminal**: `wee run` runs a workflow file, and `wee inspect` and `wee replay` read a recorded run.
  See the [CLI reference](cli-reference.md).
- **Go**: build and run the same workflows from a Go program. See the
  [Go SDK reference](sdk-reference.md).

All three use the same workflow files and the same run records.

## Improve a workflow

Compare models on recorded inputs, then check their answers against independent labels. Agreement
alone cannot establish correctness. [Review examples and freeze a dataset](cli-reference.md#wee-dataset)
to keep the same test cases across comparisons. Exporting training data is available today.

The [planned Builder](spec/authoring.md) will let you describe a process and inspect a proposed graph
or diff. Choose a model for drafting independently of the models that execute AI steps. Only an
explicit run uses the accepted workflow. See the [roadmap](ROADMAP.md) for training and integrations.
