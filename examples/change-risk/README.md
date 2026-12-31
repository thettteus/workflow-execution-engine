# change-risk

A read-only three-step workflow for a public GitHub compare: fetch the change,
extract factual signals, then produce a scored risk report. The final artifact
renders as dimension bars, findings, and actions in the UI.

Use `compareUrl` in this form:

```text
https://api.github.com/repos/OWNER/REPO/compare/BASE...HEAD
```

You choose the model, [local](../../docs/local-models.md) or hosted, with
`--model provider:model` or in Run. `GITHUB_AUTH_HEADER` is optional and raises GitHub's
shared-IP rate limit when configured in Settings. Budget is capped at $0.08 /
40k tokens / 120 seconds. Re-running against an unchanged `compareUrl` reuses
both cached artifacts for free; the HTTP fetch itself is not cached and
always refreshes.

The workflow is the merge-watch target for repository-level change analysis:

```sh
wee watch create --event merge --repo OWNER/REPO --branch main \
  --workflow change-risk --input compareUrl
```

The watcher supplies a compare URL from the last dispatched head to the new
head. It records the trigger and never writes to GitHub.

## Measuring it

- **Compare:** `risk-report.risk`
- **Label source:** a person's rating of the same comparison, entered with `wee eval annotate`, recorded outside the run
- **Trigger:** a `merge` watch, or the `compareUrl` input
