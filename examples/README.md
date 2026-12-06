# Workflow examples

The app ships four read-only starters. Choose **Templates** to open one, or run its YAML with the CLI.

| Workflow | Give it | Get back |
| --- | --- | --- |
| [PR Review](pr-review) | A public GitHub PR URL | Verdict and bounded findings |
| [Test Generator](test-generator) | A public source file URL | Plan and test file |
| [Change Risk](change-risk) | A public GitHub comparison URL | Risk report |
| [Dependency Audit](dependency-audit) | A manifest under the tool workspace root | Dependency risk summary |

Run `wee models` to discover local models, then pass a listed ID to `wee run --model`. Local models still use the workflow's token and time limits. For Dependency Audit, set `WEE_WORKSPACE_ROOT="$PWD"` before running from a local checkout. In Docker, put the manifest in the mounted `/workflows` directory.

The repository also keeps advanced source examples for building your own workflows. For example, the [approval checkpoint example](pr-review-autofix) may change a local checkout and asks for review before applying changes.

[Quickstart](../docs/quickstart.md)
