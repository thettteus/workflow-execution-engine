# Quickstart

## Web app

1. From the repo, run `docker compose up --build` and open [localhost:7676](http://localhost:7676).
2. Open **Templates → PR Review**. Click **Run** and paste a small public GitHub PR URL.
3. Choose a detected local model under **Model**. For a hosted provider or custom endpoint, open **Connections** to configure it.
4. Click **Run** and select the review step to see the result. Use **Templates → Saved workflows** to reopen an edited workflow.

[Local model setup](local-models.md) · [Docker and native setup](self-hosted.md)

## Terminal

```sh
go build -o wee ./cli
./wee cli
./wee models
```

`wee cli` runs a local tool with no credentials. Copy a model identifier from `wee models` and use it with `wee run --model`. Add each required input as `-i name=value`. When the run finishes, the CLI prints its ID for `wee inspect` and `wee replay`.

[CLI reference](cli-reference.md) · [Go SDK](sdk-reference.md)
