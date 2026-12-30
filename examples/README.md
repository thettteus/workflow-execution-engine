# Workflow examples

Choose **Browse templates** in the app to open one, or run its YAML with the CLI.

These are complete workflows, whose steps check each other. Each comes with an example, so it runs as it is.

| Workflow | Give it | Get back | Asks before |
| --- | --- | --- | --- |
| [Ask Your Docs](ask-your-docs) | A question and a folder | An answer with the passage behind each fact | Nothing: it only reads |
| [Deep Research](deep-research) | A question | A report with papers for and against | Nothing: it only reads |
| [API Security Review](api-security-review) | The description of an API and recorded requests | The confirmed flaws, with a correction and a test for each | Nothing: it only reads |
| [Three Ways](three-ways) | A problem and your criteria | Three independent solutions and a decision | Saving the decision |

These are small read-only starters:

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
