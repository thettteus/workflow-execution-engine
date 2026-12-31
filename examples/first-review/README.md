# First Review

The workflow to try first. It reads a change of a small example project, reviews it, and writes the comment a reviewer
would leave. It needs no repository, no GitHub access and publishes nothing: only the text of the change goes to the
model you choose.

```text
Read change → Review → Write comment
```

The project is one file, [cart.py](project/cart.py), and two changes to it:

| Change | What it is |
| --- | --- |
| `changes/discount.diff` | A coupon of 10% takes 10 from the total, not 10% |
| `changes/discount-fixed.diff` | The same change with the discount right |

## Try it in the app

1. Choose **Browse templates → First Review**. You get a copy of the workflow and of the project.
2. Click **Run** and choose a model. The review should find the wrong discount.
3. Make it fail: run it with `changes/missing.diff`. The first step says that the file does not exist, and the other two
   do not run, so nothing is spent.
4. Correct it: run it with `changes/discount-fixed.diff`, then compare it with the first run in **Run history**. A small
   model can still find a problem that is not there.

With no model connected, the first screen offers **Watch a recorded run** of this workflow.

## Terminal

```sh
wee run examples/first-review/workflow.yaml --model local-ollama:qwen3:4b
wee run examples/first-review/workflow.yaml -i change=changes/discount-fixed.diff --model local-ollama:qwen3:4b
```

The budget stops a run at $0.03, 20,000 tokens or three minutes.

## The recorded run

[recorded.tar](recorded.tar) is a real run of 2026-12-27 with `Qwen3-4B-4bit` on a laptop, so it cost nothing. It has not
been edited: WEE checks its log and its outputs before it plays. Record it again when the workflow changes: run it, choose
**Download bundle** in the actions of the run, and replace the file.

## Measuring it

- **Compare:** `code-reviewer.verdict`
- **Label source:** the table above says which change is right, so the answer is known before the run
- **Trigger:** the `change` input
