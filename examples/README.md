# Workflow examples

The app ships four read-only starters. Choose **Browse templates** to open one, or run its YAML with the CLI.

| Workflow | Give it | Get back |
| --- | --- | --- |
| [First Review](first-review) | Nothing: it comes with a small change | Findings and a comment |
| [PR Review](pr-review) | A public GitHub PR URL | Verdict and bounded findings |
| [Change Risk](change-risk) | A public GitHub comparison URL | Risk report |
| [Issue Triage](issue-triage) | A public GitHub issue URL | One type: bug, feature, docs, or other |

Run `wee models` to discover local models, then pass a listed ID to `wee run --model`. Local models still use the workflow's token and time limits.

These run from the CLI:

| Workflow | Give it | Get back |
| --- | --- | --- |
| [Test Generator](test-generator) | A public source file URL | Plan and test file |
| [Dependency Audit](dependency-audit) | A manifest under the tool workspace root | Dependency risk summary |

For Dependency Audit, set `WEE_WORKSPACE_ROOT="$PWD"` before running from a local checkout. In Docker, put the manifest in the mounted `/workflows` directory.

The gallery also ships [PR Review Autofix](pr-review-autofix) under **Browse templates → Advanced**. It proposes a change to one Go file and waits for approval at each write step.

[Run your first workflow](../README.md#run-your-first-workflow)
