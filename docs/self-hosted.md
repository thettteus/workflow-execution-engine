# Self-Hosted Operation

M2.6 defines the boring path: one `wee` process, one persistent state directory, and optional Docker
Compose. Hosted operation is later; this is the local/self-hosted product.

## Paths

- State directory: `.workflow` by default, or `--workspace <dir>`.
- Docker state: `/data/.workflow`, persisted by the `wee-data` volume.
- Workflow files: current directory by default, or `--dir <dir>`.
- Docker workflow files: `/workflows`, persisted by the `wee-workflows` volume.
- Templates: `--templates <dir>`; Compose mounts `./examples` read-only at `/app/examples`.
  The server reads bundles from `/app/examples/templates` and copies each example's adjacent
  `wee.yaml`, and its `project` folder if it has one, when importing it.
- Built UI: `wee serve --ui-dir <ui/dist>` serves the React app at `/` and keeps APIs under `/api`. The app
  talks to the service that serves it, on any address or published port. Under the Vite dev server it uses
  `http://127.0.0.1:7676`; change it in Settings > Server address.

The state directory contains execution snapshots, event logs, artifacts, cache entries, and non-secret
settings. Secret values remain OS environment variables and are not stored in backups.

## Release Binary

Download the `wee_<os>_<arch>` archive from GitHub Releases, put `wee` on your `PATH`, then:

```sh
wee init
wee serve --addr 127.0.0.1:7676 --workspace .workflow --dir . --templates examples/templates
```

Open the UI from a local development build, or serve a production UI build from the same process:

```sh
pnpm --dir ui install
pnpm --dir ui build
wee serve --addr 127.0.0.1:7676 --workspace .workflow --dir . --templates examples/templates --ui-dir ui/dist
```

Run a read-only template from the CLI:

```sh
wee run examples/refactor-plan/workflow.yaml --input goal="summarize the project" \
  --model provider:model --workspace .workflow
wee inspect <execution-id> --workspace .workflow
wee replay <execution-id> --workspace .workflow
```

## Docker Compose

```sh
docker compose up --build
```

Then open:

```text
http://localhost:7676
```

Use the Templates picker to import a workflow. Each import becomes an entry in the workflow library under
`/data/.workflow/workflows/<id>` in this setup, with its Workers, tool settings, and every saved version.

To start a workflow when a GitHub repository gets new commits, pull requests, issues, or CI failures, open
**GitHub watches** from the canvas or the command palette. The service checks every five minutes, or every
minute with a change-source connection that holds a read token, and passes the event's URL to the chosen input. Watches and their history
are stored in `/data/.workflow/watch`. WEE never writes to GitHub from a watch. Place your own definitions in the separate
`/workflows` volume.

The base image runs the WEE service. Templates that invoke tools such as Git or project test commands
need those executables and a checkout available to the service. Use a local binary with those tools on
`PATH`, or supply them in a derived image. The template gallery shows the required connections and inputs.

The control plane has no authentication yet (planned for M2.7), so `compose.yaml` publishes port 7676 on
`127.0.0.1` only. Do not change it to every interface, or put it behind a reverse proxy without
authentication. Anything that can reach the port can change settings, set secrets, approve mutations, and
start runs ([threat-model.md](threat-model.md) §6).

To run on a model served from this machine (MLX, Ollama, llama.cpp), see [local-models.md](local-models.md);
from the container, its base URL is `http://host.docker.internal:<port>/v1`.

Provider keys are optional until a workflow needs them. Put them in a local, untracked
`compose.override.yaml`; Compose passes them to the container, and `wee` still treats those values as
environment secrets rather than persisted settings.

```yaml
services:
  wee:
    environment:
      OPENAI_API_KEY: ${OPENAI_API_KEY}
      ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-}
      GITHUB_AUTH_HEADER: ${GITHUB_AUTH_HEADER:-}
```

Stop and restart with:

```sh
docker compose down
docker compose up
```

The `wee-data` and `wee-workflows` volumes preserve history, artifacts, cache, settings, and imported
workflow files. Reopen recorded runs from **Run history** in the UI. A key entered in Settings only
lasts for the running process. Pass keys through the environment on startup for use after a restart.
To remove everything deliberately:

```sh
docker compose down -v
```

## Backup And Restore

Stop `wee serve` before restoring.

```sh
wee backup create wee-backup.tar.gz --workspace .workflow
wee backup restore wee-backup.tar.gz --workspace .workflow-restored
```

Restoring into a non-empty workspace requires an explicit force flag:

```sh
wee backup restore wee-backup.tar.gz --workspace .workflow --force
```

For Docker Compose:

```sh
docker compose stop wee
docker compose run --rm wee backup create /workflows/wee-backup.tar.gz --workspace /data/.workflow
docker compose run --rm wee backup restore /workflows/wee-backup.tar.gz --workspace /data/.workflow --force
docker compose up -d
```

## Upgrades

Before upgrading, create a backup. Then replace the release binary or rebuild/pull the Docker image and
start `wee serve` again. There are no schema migrations in M2.6; if a later version adds one, it must be
append-only or explicitly documented here before release.
