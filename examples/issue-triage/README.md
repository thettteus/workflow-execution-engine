# issue-triage

Reads a public GitHub issue and returns one type: `bug`, `feature`, `docs`, or `other`. It is read-only and
makes one model call.

```sh
wee run examples/issue-triage/workflow.yaml -i issueUrl=https://github.com/OWNER/REPO/issues/NUMBER --model provider:model
```

The AI step sees only the opening title and body. The request names them in `responseFields`, so labels,
comments, and the resolution are dropped before anything is recorded and cannot reach the model, a dataset,
or a report. GitHub returns the text as it is now, so an author's later edits are included.

You choose the model, [local](../../docs/local-models.md) or hosted, with `--model` or in Run.
`GITHUB_AUTH_HEADER` is optional and raises GitHub's rate limit. The budget stops a run at $0.02, 40,000
tokens, or 120 seconds.

To triage each new issue, save the workflow in the app and start a watch:

```sh
wee watch create --event issue --repo OWNER/REPO --workflow issue-triage --input issueUrl --skip-bots
```

## Measuring it

- **Compare:** `classify-issue.type`
- **Label source:** the type label the repository's maintainers gave the issue on GitHub
- **Trigger:** an `issue` watch, or the `issueUrl` input
