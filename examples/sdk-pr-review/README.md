# sdk-pr-review

This Go SDK authoring example shows three review steps in parallel, a fan-in step, then terminal
and Git tool calls. For a runnable introduction that uses a real input and pauses for approval,
start with [Issue triage with the Go SDK](../sdk-external/README.md).

It exists to prove two things:

- **REQ-SDK-03 — small API.** The whole program is under 100 lines, enforced by
  `examples.TestSDKFlagshipUnder100Lines`.
- **REQ-SDK-01 — shared format.** `sdk.TestSDKAndYAMLHashIdentical` verifies that equivalent Go and
  YAML definitions have the same content hash.

## Running this example

Treat this as an authoring reference. It has no step that loads a PR diff, applies a fix, or stages
changes. If you choose to run it, use a disposable checkout. It makes paid OpenAI calls and explicitly
bypasses approval, so the final Git step can commit any changes already staged in the current checkout.
For a workflow that fetches the PR and asks for approval before applying changes, see
[PR Review Autofix](../pr-review-autofix/README.md).
