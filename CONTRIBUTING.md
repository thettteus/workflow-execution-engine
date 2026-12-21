# Contributing

Thanks for looking. Before anything else, know what kind of project this is: `wee` is **spec-driven and
milestone-sequential**. Behavior is specified in [docs/spec/](docs/spec/) before it is built, milestones run
in order, and scope decisions belong to the project owner. That makes some contributions easy to accept and
others easy to decline — this page exists so you know which is which before you spend an evening on it.

## Read first

1. [docs/CONSTITUTION.md](docs/CONSTITUTION.md) — the binding rules. Changes only via a recorded ADR.
2. [AGENTS.md](AGENTS.md) — the index: what to read, in what order, and where the current state lives.
3. [docs/ROADMAP.md](docs/ROADMAP.md) — its **Current state** line names what is delivered and what is
   next. That is the resumable state of the project.

## Propose before you build

The constitution's third process law is "never invent scope." In practice:

- **Bug fix or chore?** Open a PR directly. Small, self-contained, obviously correct — go ahead.
- **Anything else?** Open an issue first. A feature that the roadmap and specs don't already ask for won't
  be merged just because it works; it needs to be placed in the plan first. That's not a judgment on the
  idea, only on its timing.
- **New third-party dependency?** Present findings and a recommendation; the decision is the owner's, per
  PRIN-07. Never a unilateral swap.
- **Irreversible or contested technical choice?** It needs an [ADR](docs/adr/) before it's pinned.

## Gates

Everything below runs in CI as three independent workflows. Run them locally first — none of them need
network access or an API key:

```sh
go build ./... && go vet ./... && go test ./... -race
(cd examples/sdk-external && go test ./... -race)
cd ui && pnpm install && pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

Use plain language in the UI and docs. Explain legacy field names next to working examples.

## Commits

One commit per **logical unit of work** — a package, a bug fix, a doc pass. Not a squashed milestone, and
not a file-by-file trickle. Each message should stand on its own for `git blame` and `git bisect` without
needing the rest of the branch as context, and where feasible each commit should build and pass its own
tests.

```text
M2.7: <summary>     milestone-scoped work
fix: <summary>      a bug found along the way
ci: / chore: / docs: <summary>
```

## Tests

New behavior needs a test that fails without the change. Requirements carry stable IDs (`REQ-*`, `NFR-*`);
when your change delivers or verifies one, name it — in the spec entry, and in the test that proves it.

## Report a problem

Open an issue with:

- the version: the `@v…` in your `go.mod`, or the commit you built from;
- `go version` and your operating system;
- the commands you ran, and the output or error in full;
- for a run, its execution ID. `wee inspect <id>` and `wee replay <id>` show what was recorded, and
  `wee replay` calls no model.

Do not paste API keys. Report a security problem as [SECURITY.md](SECURITY.md) describes, not in a
public issue.

## Contribute a test

A failing test is the clearest bug report. Put it next to the code it exercises, name the `REQ-*` it
checks when there is one, and open a PR with only the test if you do not have a fix. For the SDK, a
case in [examples/sdk-external](examples/sdk-external/main_test.go) shows the behavior the way an
external program sees it. A fixture provider, as that example uses, keeps a test free of API keys
and network calls.
