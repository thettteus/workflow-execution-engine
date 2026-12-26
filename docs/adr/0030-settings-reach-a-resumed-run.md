# ADR 0030: Settings reach the next run and a resumed run

- **Status:** Proposed
- **Date:** 2026-12-25

## Context

A person changes something in Settings because a run just failed, and expects **Resume** to go on with the change.
Keys and provider addresses already worked that way, because they are read when they are used. The rest did not:

- The cache mode and the default cost limit counted for the next run, and a resumed run ignored them.
- A step that names a connection got the one saved when the run started.
- The workspace root was saved and never used. Only `WEE_WORKSPACE_ROOT` in the environment of the server worked,
  which needs a restart.

REQ-RUNTIME-06 says that a resumed run follows its frozen snapshot alone. That keeps finished work and the record
honest, and it also froze things that never belonged to the workflow.

Options:

1. **Keep the snapshot as the only source.** The person starts a new run and pays again for the steps that finished.
2. **Resume with the saved workflow and the Settings of now.** Finished steps would sit beside steps of another
   version, and the record would no longer say what ran.
3. **Keep the workflow and its inputs frozen, and read Settings again.**

## Decision

**A run that starts, goes on or is repeated uses the Settings of that moment. The workflow, its AI steps and its
inputs stay the ones the run recorded.**

1. **What is read again:** keys, provider addresses, connections, the cache mode, the default cost limit and the
   workspace root. A connection deleted since keeps what the run recorded.
2. **What stays:** what the person chose for that one run, and the cost limit of the workflow itself. The spending
   of the earlier part of a run still counts against the limit.
3. **The workspace root** in Settings is the value of `${WEE_WORKSPACE_ROOT}`. Only a workflow whose `wee.yaml`
   names that variable follows it, so Settings cannot move the folder of any other workflow, nor allow a command or
   a host. In the app, Settings win over the environment the server started with. For `wee run`, the variable set
   for the command wins over Settings. Settings refuse a path that is not a folder.
4. **The record.** The run parameters of an execution hold the cache mode and the cost limit of its latest part.
   The snapshot is not rewritten.

## Consequences

- A person who saves a key, raises the default limit or points to another folder presses **Resume**. Nothing
  restarts, and finished steps are not paid for twice.
- A correction to the workflow needs a new run. **Resume** and **Re-run** say so, and so does a step that can only
  be fixed that way.
- Changing the workspace root between two parts of a run lets its steps read one folder and write to another. It
  also changes which file a pending or standing approval reaches (ADR 0027), as editing `wee.yaml` does.
- The SDK and `replay --execute` keep the options they had: they do not read Settings.
