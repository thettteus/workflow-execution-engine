# ADR 0029: An AI step may read through tools, up to a limit

- **Status:** Proposed
- **Date:** 2026-12-25

## Context

An AI step answers in one call, from what earlier steps handed to it. It cannot open a second file or search again.
[ADR 0006](0006-model-provider-integration.md) and [ADR 0008](0008-tool-backed-graph-nodes.md) decided that tools run as
steps of their own, and that no model chooses what a tool receives.

That works when the workflow knows in advance what to read, such as the diff of a pull request. It does not when the
next thing to read depends on the last one. A reviewer of a diff cannot look at the callers of the function that
changed. A question about documents gets one search.

Two facts about the rule today:

- **It is not kept.** In `pr-review-autofix`, an AI step writes the address that the next `http` step reads
  (`${locate-file.originalUrl}`).
- **The format already has a place for the opposite.** A Worker has had a list of `tools` since the first version. It is
  validated, hashed and shown in the editor, and no call uses it.

A small test shows what one search costs. It asked 12 questions about these docs, each in English and in Portuguese, and
counted those whose answer was in the first five passages:

| Who chose the words, for a plain keyword search | Found, of 24 |
| --- | --- |
| The person's own question | 3 |
| Qwen3 4B, one search | 3 |
| Qwen3 4B, up to three searches | 8 |

One person wrote the questions, and the test told the model when the answer was still missing. Read it as a hint, not as
a benchmark.

Options:

1. **Keep the rule.** The workflow fetches everything first, or the step works without it.
2. **An agent step.** The model picks any tool, changes included, until it says it is done. Approvals would show up in
   the middle of a step, and the graph would no longer say what a run can do.
3. **Let a step read, up to a limit.** Changes stay steps of their own.

## Decision

**A model may look. Only a step may act.** An AI step can use the read-only tools it lists, up to the number of calls it
declares. In PRIN-05, this takes the place of "The engine owns the loops, not the model":

> - **The engine owns the workflow. A model may look things up inside its step.** The engine decides which step runs
>   next, and owns retries, branches and merges. A step may let its model read, through the tools the step lists and up
>   to its limit of calls. The engine runs each call, records it, and stops at the limit. Anything that changes something
>   is a step of its own, with its own approval.

1. **What it may use.** Reading and listing files, `git status`, `git diff`, and search when it exists. A call that
   would change something is refused, and no approval is asked for. `http` stays out until it checks redirects against
   the allowlist, because a text the model reads could make it put data in an address.
2. **The limit.** `maxToolCalls`, a new field with no default. Without it a step works as it does today, so a list of
   `tools` in a saved definition gives nothing by itself.
3. **The budget** is checked before each call to the model, and not only before the step.
4. **The record.** Each call logs `ToolCalled` and `ToolResult`, as a tool step does. What came back is stored, and
   joins the list of what the step saw.
5. **The cache.** A step that used a tool runs again the next time, because the files may be different.
6. **Comparing models.** Each model may read different things. The report says what each one read, and a dataset example
   keeps it.

## Consequences

- A bug hunter can open the callers of a changed function, and a question can be searched again with better words.
- Such a step varies more from run to run, can cost up to its limit, and is not free the second time. A step that does
  not need it should not have it.
- Small local models may use it badly. Fetching everything in earlier steps stays possible.
- Both model clients learn tool calls, whole and streamed. ADR 0006 said that this would reopen the question of the
  vendor SDKs. We keep our own clients: tool calls are a few more fields of the same request, and PRIN-07 has not
  changed.
- To change with it: PRIN-05, REQ-WORKER-05, the pages on [workers](../concepts/worker.md) and
  [tools](../concepts/tools.md), and the two comments in the code that say no model shapes the input of a tool.
