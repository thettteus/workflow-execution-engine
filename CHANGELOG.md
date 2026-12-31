# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). This project will follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) from its first tagged release.

## [Unreleased]

### Added

- Four complete workflows, first in **Browse templates**. **Ask Your Docs** answers from a folder of documents with the
  passage behind each fact. **Deep Research** answers from published papers, for and against. **API Security
  Review** finds the flaws of an API in its description and in recorded requests, and sends it nothing. **Three Ways**
  compares three solutions that did not see each other.
- An AI step can read the inputs of a run, such as a question. Choose them in **Reads**
  ([ADR 0034](docs/adr/0034-an-ai-step-names-the-inputs-it-reads.md)).
- **Search documents**, a step that finds the passages of a folder about some words, with their headings, their
  file and their lines. You choose how much text it gives. It only reads, so it asks for no approval.
- A search of documents can also compare meanings and put the best passages first, with two small models of a model
  server on your computer. Choose them in **Run**, or name them in the step. Without them it matches words. If one does
  not answer, the run stops and says which ([ADR 0035](docs/adr/0035-search-by-meaning-with-small-local-models.md)).
- The result of a search says which models it called, and why each passage is there: a chosen section, its words or its
  meaning. The page of a run shows the models that it used.
- **Prepare run** shows every model of a run in one place, with a list that you can search. An AI step can leave its model
  to **Run**, and `--keep-step-models` keeps the ones that steps name
  ([ADR 0036](docs/adr/0036-an-ai-step-may-leave-its-model-to-the-run.md)).
- **List pages and headings**, a step that gives the contents of a folder of documents. An AI step chooses sections from
  it, and **Search documents** opens those first. A search can also leave out what an earlier one gave. **Ask Your Docs**
  works this way, and reads on once more when the check finds no answer.
- An AI step reads a long text as text, with its lines, and not as one line of JSON. The inputs of the run that it reads
  come after it.
- WEE finds the models of oMLX.
- Try WEE in the browser, from a link in the README. It opens in a temporary computer of your own GitHub account.
- **Watch a recorded run** on the first screen when no model is set up. It plays a real run at the pace it had, and
  nothing runs.
- **First Review**, a template that comes with a small project to try. It needs no repository and publishes nothing.
- `wee serve --public-url`, for a server behind a forwarded port. The port must stay private, because WEE has no login.
- The lists of conversations and notes are easier to read. Conversations go by day, with the last request, the changes
  saved and the drafts that wait, and a search marks the words it found. Notes start from examples, say how many tokens
  they add to each request, and come back with **Undo** after you delete one.
- See the draft of the assistant on the canvas before you save it, with the steps that are new, changed and removed.
  Switch between the draft and the saved version, and choose a step to ask for a change to it alone.
- The version history says what you asked for and what the assistant answered, for each change by AI, and shows only
  those with **By AI**. **Go back to this version** saves any version again as the newest one, and nothing is lost.
  **Undo this change** does it from the conversation.
- Write to the assistant while it works. Requests wait in order, where you can change or remove them, or press **Stop
  and send now**. The browser tab says when it ended.
- **Change this** on each part of a draft asks for a change to that part.
- A test shows the success criteria of the step beside what it returned, and the assistant says what WEE checked and what
  it did not.
- The assistant works in more than one move. It searches the project, says its plan, and reads until half of the budget
  of the request is used. When something is not clear it asks, with choices to press.
- Test a step the assistant changed, right after you save the draft. The step runs alone, with what the steps before it
  returned in an earlier run, under the same limits and approvals as any run. The assistant then reads the result and
  corrects the step if it is wrong. Nothing runs until you press **Test**, and a test does not count in the run list, the
  charts or the evaluations ([ADR 0022](docs/adr/0022-step-test-runs.md)).
- Conversations with the assistant stay in the project and not in the browser. Search them, name them and delete them.
  Two windows no longer overwrite each other
  ([ADR 0033](docs/adr/0033-the-assistant-keeps-its-history-in-the-project.md)).
- **Notes of the project** hold in every conversation, such as "labels are in Portuguese". The assistant can suggest one,
  and only you keep it.
- Move inside a conversation: from request to request (Alt or Option with the arrows), to the draft and to the end. Steps,
  files and runs that an answer names open with a click.
- See what goes with each request and about how many tokens it takes, and leave out what you do not want to send. What
  the assistant opened before stays known in the next requests.
- The assistant can look before it answers. With **Can look at the project** on, it opens files, the changes not
  committed and past runs of the workflow, up to a limit, and shows each thing it opened or was refused. The switch is
  off at the start and is kept for each project and model provider. It never opens files that usually hold secrets
  ([ADR 0032](docs/adr/0032-the-assistant-may-look.md)).
- A step that failed offers **Resume from here** and **Fix with AI** where it shows the error. The second writes the
  request in the assistant, with the reason, for you to read and send. A step you changed after the run says that only
  a new run uses the change.
- See what an AI step is thinking and writing while it works, on its card and in its panel.
- Raise the limit of a run that stopped at it and go on, with **Raise and resume** or, for a cost limit,
  `wee run workflow.yaml --resume <id> --budget <usd>`. The steps that finished are kept, and the workflow keeps its
  own limit ([ADR 0031](docs/adr/0031-a-limit-keeps-what-was-paid-for.md), proposed).
- A file that a step rewrote opens at what changed in it, and so does an AI step the assistant corrected, since the
  draft before or since the saved version. An output names the ways to read it: **Changes**, **Formatted** and **JSON**.
- Steps that write, run or send something say **Asks first** on the canvas, in their settings and before a run.
- Draft or revise a workflow from a description with a model you choose, hosted or local, from the SDK
  (`sdk.Author`, `sdk.Accept`), the CLI (`wee draft`) and the web app (**AI assistant**). WEE checks the
  draft like any workflow, plus unknown tools, unresolved `${step.field}` references, terminal commands
  with spaces, budgets too small for their AI steps and steps that pretend to be approvals. It lists
  the changes with budget, tool, approval and model changes first, and shows the instructions, rules and
  success criteria an edit adds or removes. The assistant stays beside every view, names the step or workflow
  each request changes, keeps refining an unsaved draft, and can be stopped while it writes. A revision returns
  only the parts it changes, and a request about one step cannot change another
  ([ADR 0025](docs/adr/0025-revisions-return-only-what-changes.md)). Drafting never runs the workflow, calls its
  tools, grants permissions or approves anything. Saving keeps edits made to the workflow meanwhile, refuses a draft
  only when both changed the same part, and records the authoring model, tokens and cost beside the version
  ([ADR 0024](docs/adr/0024-ai-authoring-boundary.md)).
- A draft describes each AI step it adds: what it is for, where it runs, what it reads, its model, instructions,
  rules, answer and success criteria. It names the connections it adds and removes. **Write with AI** fills a step you
  added by hand, starting from what you typed.
- The assistant shows its work as it happens: what it sends, what the model thinks and writes, the step it is on,
  what WEE checks and every new attempt, with time, tokens and cost. Each workflow has its own conversations, two
  workflows can have a request each at the same time, and a reload brings them back. `POST /api/author` reports
  the same progress, one JSON object per line, when asked for `application/x-ndjson`.
- Correct a change where you read it: an AI step you are editing, a draft of the assistant, or a file a run wants
  to write, one change at a time or the whole file. A review then offers **Approve with my edits**, and the steps
  after it read your text. The approval route takes the text as `edit`
  ([ADR 0026](docs/adr/0026-approve-with-an-edit.md)).
- See what a workflow uses before you run it: models, keys, sites, commands and folder, each with its state, in
  **Prepare run** and **Details**. A missing key is named with the step that needs it, and added right there.
- A step shows the address it uses, not only the name of the input, and a run that published something links to it
  from the step, its output and the run.
- A step shows what it made as the thing itself: the text it published or wrote, a diff, a file, data, an image or a
  PDF, each formatted by its kind, on the card and whole in the output window. A command that ended with an error
  code, or a site that refused, shows it instead of "done".
- The file and web request tools keep files that are not text, such as a PDF or an image, whole: `contentBase64` or
  `bodyBase64`, with `contentType`. They arrived damaged before.
- Skip a question you already answered: **Don't ask again** in a review lets that step do the same thing in later
  runs of the saved workflow. A file it writes may have another text; another file, command or address asks. The run
  says that an earlier approval answered, and **Ask again** in the settings of the step takes it back. The approval
  route takes `remember` ([ADR 0027](docs/adr/0027-approvals-that-stand.md)).
- A review shows a new file as it reads, with its Markdown rendered and its code in colors, beside the unified and
  split diffs. The output of a step that wrote a file shows that file instead of the number of bytes.
- Each finding of a reviewing step shows the code it points at. Ask for a fix, dismiss it, or copy it. A dismissed
  finding can improve the step that reported it.
- Each open workflow keeps its own run, panel, selected step, place on the canvas and undo history. Its tab says how
  its run stands and what the assistant does to it. A reload brings all of it back.
- The browser's Back and Forward go through what you opened, and a reload stays on it.
- Run charts in the Orchestrator: the last 30 finished runs followed from workflow to result and failure
  reason, by number of runs, AI spend or working time; AI spend per run and by step; time split between AI
  steps, tools and waiting for approval; and the runs of each workflow. Select a workflow to narrow them. They replace the seven-day totals. `GET /api/executions` reports the time
  split, the spend by step, and the failed step and reason of each run.

- Issue Triage starter (`examples/issue-triage`): reads a public GitHub issue and returns one type, from the
  opening title and body only. Its baseline against maintainers' labels is in
  [experiment](examples/issue-triage/experiment/README.md).
- Watches can start a run for each new issue (`--event issue`) or failed CI run
  (`--event workflow_failure`), once per issue or attempt, with the same bot filter and spend cap. The app
  creates every kind of watch, pull requests included, under **GitHub watches**.
- `http` steps can keep only named fields of a JSON response with `responseFields`, so the rest is never
  recorded or sent to a model.
- Add a step by what it does: one searchable list of actions such as "Read a file", "Run a command" or
  "Commit", at the end of the workflow or inside a connection.
- Tool steps have forms with a field for each value, which can come from a workflow input or an earlier
  step. Terminal and web steps say when the workflow is not allowed to use a command or host, with the text
  to add to `wee.yaml`. `GET /api/workflows/{id}` reports those permissions as `access`.
- **Run from the terminal** shows the `wee run` command for a run, before it starts or after, with the same
  inputs, cost limit, cache mode and model (`POST /api/run/command`, `GET /api/executions/{id}/command`).
- Duplicate or delete a saved workflow from the Orchestrator. Recorded runs stay, and WEE says when a GitHub
  watch uses the workflow.
- Fill an AI step's instructions, rules or criteria from a Markdown file.
- A step shows its output on the canvas and opens it with the step's name, type, time and AI cost. A listed folder
  reads as files and folders, and a command as its text, with the JSON one press away. Copy and download are in
  Run activity too.
- Actions such as run, save, copy, download and delete have an icon.
- Changes look as they do on a pull request everywhere, the assistant's drafts included: one box for each file,
  red and green lines, line numbers, the changed words marked, and how much each file adds and removes.
- A log row shows where to open it, the start of its content and how many lines are folded, or how many lines a
  diff adds and removes.
- The log of a run is grouped by step, with the name, icon and state of the step on the canvas. Point at a group to
  outline its card, open it to bring the card into view, or select a card to open its group.
- A failed run says what changed since the workflow last worked: its steps, AI definitions or inputs.
- **Version history** lists every saved version of a workflow and what each one changed.
- **See changes** shows an edit to an AI step before you save it. Choosing another version shows what it changes first.

### Changed

- An AI step that reads a JSON web response gets it once, not twice. On a GitHub comparison, that part of the request
  went from 13,699 to 7,040 tokens.
- The assistant and AI steps send fewer tokens: the format of the answer goes without white space. Between its calls the
  assistant also reuses what the provider kept of the one before, and says how many tokens that was. Costs now use the
  lower price of cached input, for OpenAI and Anthropic.
- A cost or token limit stops only what has not started. Steps at work finish and keep their results. **A run that passes
  a limit in its last steps now succeeds with a warning, and `wee run` returns 0 for it instead of 2.**
- **Templates and `wee init` name no model any more.** Choose one in **Run** or with `--model provider:model`; without
  one the run does not start, and says which models you can choose. A step that names a model works as before. PR Review
  still names two, because its cascade is what it shows. The assistant leaves the model out of the steps it writes unless
  you name one, and asks which model to use the first time.
- The template gallery keeps the workflows whose results can be compared and labeled: PR Review, Change Risk,
  Issue Triage and PR Review Autofix. Test Generator and Dependency Audit stay in `examples/`.
- The canvas draws connections in right angles around the steps, writes each condition on its line ("if
  approved"), and after a run shows the path it followed and the steps it did not run. Pointing at a step brings
  its connections forward. Steps have readable names, and every workflow reads from left to right.
- Zoom, arrange and add step share one bar. A workflow opens whole when it stays readable, and is framed again
  when Run activity opens.
- A step card has the same rows in every state: name and action, what it works on, how it went with cost and time,
  and what it made or how to fix what went wrong. Cards beside each other line up.
- A long workflow goes on in a second row when the window cannot show it whole in one, not always after six
  steps, and only the steps before a written condition stand further apart.
- A review opens beside the canvas, where the settings of a step do, and no longer inside Run activity. It keeps its
  question and its buttons on the screen while you scroll what it is about. Close it to decide later: it waits on the
  card of its step. It opens and closes by itself, never over what you are writing.
- Panels take turns: the one you opened last is in front, and the one behind it comes back as you left it. They open,
  close and swap in one movement. The canvas shows the step in focus, and goes back to your place and zoom when the
  panel closes.
- Run activity is one line that says how the run goes, with **Cancel** or **Resume**. It opens, closes and changes tab
  only when you do it. History keeps up with the run on screen.
- A step that a cancel stopped reads as cancelled, not as failed.
- Steps stand out from the canvas. An AI step takes the opposite tone of the theme, dark on light and light on
  dark, and a tool step has an icon colored by what it does. Each card says what the step does,
  or what it still needs.
- Step settings open on what the step does. Model, what it reads, rules, answer, success criteria and retries
  are one line each, with the current value, and open in place. A run's output moved to a **Result** tab, the
  name is edited in the title, and each rule has its own box. An AI step's answer is a list of named fields
  instead of JSON Schema, which remains available under **Advanced**.
- The Editor says when an AI step has unsaved changes, because a run uses its last saved version.
- Renaming a step updates the references to it in other steps.
- The command palette uses the same icons and step list as the canvas, and shows the shortcut of an action
  that has one.
- Evaluations use one card for saved, running and per-model results. It states the verdict and places each
  model on a 0–100% scale with its 95% interval and the share needed to switch. `GET /api/evals` reports
  that interval, the threshold, and the time and cost per case. The scale is solid as far as the evidence
  goes, so a model is ready to try when the solid part reaches the share needed. A report also says how much
  less or more each model costs per case than the reference.
- A run's page opens with its outcome and places every step on the run's time, with one bar for each time it ran
  and waiting for approval apart from work. A failed run opens on the step that failed.
- A run you stopped by rejecting a change says so, with your reason, instead of an error. It offers **Re-run** and
  not **Resume**, which would only stop at the same rejection.
- An evaluation report opens with its verdict and shows every case against every model, so the answers
  that differ are one click away.
- The web app works without a mouse. Esc closes or goes back one level at a time, arrows move inside tabs,
  lists and charts, Alt/Option + 1 to 5 opens a view, and `?` lists the shortcuts. Screens, panels and
  charts move between states, and only fade when the system asks for reduced motion.
- Navigation moved to a dock that floats at the left of every view, and the Editor's header floats over
  the canvas in one row instead of three. Templates, import and export are in its ⋮ menu; clearing a run's cache and downloading its
  bundle are in the run's ⋮ menu. A run opened from its tab or the Orchestrator fills the Editor, and a
  run never appears under another workflow's canvas.
- A run's **Metrics** tab leads with cost, time, tokens and reused results, then shows cost by step, the
  slowest steps, and retries, format errors and failures, above the table of every step.
- The Orchestrator opens with the share of runs that succeeded and the result of each one. Each chart leads
  with what it shows: the reason behind most failures, the cost of a successful run, the step that costs most.
  Its charts, a run's metrics and the evaluations share the same cards, marks and colors.
- Comparing two answers in an evaluation starts with what each model decided. Findings on the same line are
  together, and the ones more than one model flags come first. Recording your own verdict takes a letter, one
  sentence and Ctrl/⌘ + Enter, which opens the next disagreement.
- Docs shows one page at a time, with a search over every section, an index of the commands and calls in each
  reference, and code that is highlighted and ready to copy.
- Every view, panel and dialog fits the window, from a phone to a wide monitor and in a low window. The step panel
  has the full height beside the canvas, with Run activity under the canvas, and takes the canvas's place in a
  narrow window.
- **Prepare run** is one column that starts at its first input, ready to paste into. It names the pull request a
  link points to, and says next to **Run** what is still missing.
- Notifications show what happened by icon and open the run they are about. The pop-up leaves on Esc, on a
  click elsewhere, or after a few seconds; one that waits for your review stays until it is answered. The list
  closes the same ways. They cover every run the app follows and name its workflow.
- When the connection to the server drops, the app says so and connects again by itself.
- Settings, GitHub watches, templates, Datasets, Help and the new evaluation use the same controls: switches,
  grouped rows, option cards and tabs. Settings shows each connection on one line that opens to its fields, and
  the Orchestrator opens it on the section you pick.
- Deleting a workflow, removing a watch, and closing a workflow with unsaved edits or a run that goes on ask in a
  dialog that opens on **Cancel**, instead of the browser's own.
- History lists the newest run first, with when it started.
- The dark theme is lighter, with softer text and clearer borders.

### Fixed

- `.env` stays out of the Docker build context. It never reached the image, but its keys stayed in the build cache.
- The assistant suggested the same note again with its words in another order, also after you kept it.
- **Ask for the whole workflow** now holds for the requests after it. They went back to the step chosen before.
- The assistant no longer loses a draft when WEE finds a problem in it. The model now sees its own answer and corrects it.
  Before, only the correction was left, so a request for a new step could end with no draft and an answer that said
  otherwise. When no draft was made, the conversation now says so.
- A step that the assistant added between two others could land on top of the next one on the canvas after you saved.
- Cost limits work with the current models of OpenAI and Anthropic. Most of them had no price in WEE, so they counted as
  $0 and a limit in dollars never stopped them. Long prompts and names with a date are priced too, and Claude Sonnet 5
  has its current price. **A run that spent without a count before can now stop at its limit.**
- A draft you saved keeps showing what it changed, line by line, after a reload, and says when you saved it. The settings
  of an AI step have **What changed**, which compares its version with the one before. The assistant no longer says that
  something is done while it is only a draft.
- The last run you send to the assistant carries what the step returned as text. It went encoded, which cost more tokens
  and was hard for a model to read.
- A long conversation with the assistant keeps what you asked at its start. Only the last ten requests were sent.
- An answer cut at the output limit of the model is finished with one more call, in place of being lost and paid for
  again. If it is cut again, the error names the setting to raise.
- A review you answered leaves the notification list. It used to ask again.
- When a run stops for a second review right after the first, a double click on **Approve** no longer answers both.
- The assistant works on a workflow that has an AI step without a saved version. It used to refuse every request. What
  you type in such a step stays while you look at another one.
- What a run could not do is said where its dialog opens, not after the last field.
- On a phone, **Ask AI** no longer covers the buttons of a review.
- The **Small model** mark is only on AI steps.
- Saving a workflow to the library no longer fails when `wee serve` runs with a relative `--workspace`,
  which is the default.
- Evaluation reports saved before the reference model was recorded open instead of failing.
- Evaluation reports saved before each model's choice was recorded show it, and count it against your verdicts.
- An evaluation of something other than a review no longer asks for an approve or request changes verdict.
- Opening an old run no longer sends a "Run finished" notification. A run that still waits for a review does.
- Opening a saved workflow from the Orchestrator shows its steps instead of leaving them off screen.
- Step settings show the text of a new AI step version saved elsewhere, instead of the previous text
  under the new version number. Unsaved edits are kept.
- A removed notification no longer comes back when its run reports something new. Turning on browser alerts from
  the list also saves the setting, and a changed notification setting applies without a reload.
- Closing Settings saves a key that was typed but not saved, instead of dropping it.
- Datasets show dates in local time instead of UTC.
- An evaluation that ended while its page was closed shows its results, instead of saying that it failed.
- A step that runs again after a change request adds up its cost, tokens and time instead of showing only the last.
- Undo changes only the workflow on screen.
- Changing the window size no longer leaves the selected step, a menu or the actions of an assistant's draft out of
  sight, and no longer loses your place in the conversation.
- A model request that fails says why, in the provider's words. When the server is not running, the app says so
  instead of "Failed to fetch".
- A web request that fails says why in the server's words and gives one hint that fits, such as saving a valid
  token, instead of general ones about the sandbox.
- A reference inside a longer text, such as `token ${env:NAME}`, is refused with its step and line. It used to be sent
  as written, so GitHub answered "Bad credentials" whatever the token was. The assistant is told not to write them.
- The browser no longer fills a key field in Settings by itself, which could save an old key when Settings closed.
- What you change in Settings counts for the next run and for a run you resume, continue or repeat, without a
  restart: keys, provider addresses, connections, cache mode, default cost limit and workspace root. The workspace
  root now works: it is the folder of every workflow whose `wee.yaml` asks for `${WEE_WORKSPACE_ROOT}`. The workflow
  and its inputs stay the ones the run recorded ([ADR 0030](docs/adr/0030-settings-reach-a-resumed-run.md)).
- When a step's first model gives the wrong format, the step names the model that answered instead and says why.
- **Re-run** works for a workflow with required inputs, and `wee run --resume` follows `--cache`.
- A step without its key says which key is missing and where to save it. A review shows the text a web request
  publishes, and the assistant knows the names of the keys saved in Settings.
- Settings confirms a save only when the keys are saved too, with a check on the button and beside the key.
- A key saved or cleared in Settings updates the warnings in the rest of the app at once.
- An error in the app shows what happened and a **Reload** button instead of a blank page.

## [0.1.0] - 2026-12-20

The first tagged release. It publishes the Go module so a program can depend on it with
`go get github.com/thettteus/workflow-execution-engine@v0.1.0`. No `wee` binaries are published: build
the CLI and the web app from a checkout as the [README](README.md) shows. What the release contains is
listed in the README's [Available today](README.md#available-today). The milestone history in
[docs/ROADMAP.md](docs/ROADMAP.md) and the execution plans ([Phase 1](docs/EXECUTION.md),
[Phase 2](docs/PHASE-2-PLAN.md)) records how each part was delivered and verified.

### Compatibility

- Requires Go 1.23 or newer.
- Before 1.0, a minor version may change the public Go API: `sdk` and the `core/...` packages. Each change
  is listed here. A patch version does not change it.
- Workflow and Worker files (YAML or JSON) keep their keys. Files that load today keep loading.
- A Worker built in Go now has the same identity as the same Worker read from a file, so its content hash
  differs from earlier builds. The first run after upgrading misses the cache for that Worker once.
  Recorded runs, Worker files, and datasets keep their hashes.

### Added

- `CONTRIBUTING.md`, `SECURITY.md`, and this changelog.
- The SDK guide starts from an empty module: install, a first run with a typed result, the same workflow
  through `wee run` and the Editor, a refused run with its fix, and troubleshooting.
- `go run . -export <dir>` in `examples/sdk-external` writes the example as Workflow and Worker files.
- A test runs one workflow through the SDK and through the `wee run` loader and compares the graph,
  each Worker's definition hash, and every node's result. CI also runs the example module's tests.

### Security

- Commands of the terminal tool and Git hooks start without the keys and tokens in the environment of WEE. A command
  that needs one gets it by name, under `terminal.env` in `wee.yaml`. **A workflow whose command read a key from the
  environment has to name it now.**
- `wee serve` answered every origin with `Access-Control-Allow-Origin: *` and has no authentication. Any
  web page could rewrite a provider's base URL through `PUT /api/settings`, then start a run and receive the
  provider API key; it could also approve mutations, start unattended runs, and set arbitrary environment
  variables. Changes:
  - The API now serves only its own origin and loopback origins, echoing the origin instead of `*`.
  - The WebSocket accepts the same origins.
  - A loopback listener refuses non-loopback `Host` headers (DNS rebinding).
  - `/api/secrets` accepts only credential-shaped names.
  - `compose.yaml` publishes the port on `127.0.0.1` only.

  See `docs/threat-model.md` §6. Authentication is still M2.7.

### Fixed

- The event-log hash chain forked in every execution with two or more approval decisions. `wee serve`
  recorded decisions through one log instance while the resumed run appended through another, and each
  cached its own chain head. Appends are now serialized per file across instances, and a cached head is
  trusted only while the file size matches. Logs recorded before this fix still fail verification and are
  left unmodified.
- `wee replay <id>` now verifies the hash chain and fails with `integrity: FAILED` on a break. Before, the
  chain was written but never checked outside tests.
- Spend on model calls whose output the contract rejected was dropped: only the final successful attempt
  was counted, and a node that failed counted nothing. Rejected attempts now count toward the node, the
  budget, the server's run summary, the audit, the CLI's running total, and the UI. `Failure` events carry
  `costUsd`/`tokens`, and `Retry` events carry per-attempt spend.
- A resumed run started a fresh budget, so every approval pause reset the cost and token limits. A resume now
  continues the execution's recorded spend and halts before dispatch if it already exceeds a limit. Duration
  still restarts per segment.
- The node cache key did not cover a Worker's objective or constraints. Editing a `*.worker.yaml` in place
  without a version bump served the old output from cache. The key now includes the definition's hash, which
  invalidates existing cache entries once.
- Separate cache instances on one workspace (one per run, plus the server's) could drop each other's entries,
  and a run in flight could resurrect entries a "clear cache" had removed. The index is now re-read under a
  per-directory lock on every operation.
- `pr-review-autofix@1.2.1`: `push-plan@1.0.1` and `locate-file@1.0.2` add `pattern` constraints, so a
  malformed SHA, branch, or non-GitHub URL fails the contract before reaching a tool. The template bundle was
  regenerated.
- The flagship case study and README attributed run `3b8c09`'s rejection to a dropped copyright header. The
  recorded artifacts do not support that: the model fetched the head commit's file, and the verifier
  rejected an unchanged file for a wrong reason. Both documents are corrected.
- `docs/VISION.md` no longer implies built-in webhook or cron triggers. CI, cron, and hooks invoke `wee run`.
- The lint job had never succeeded on any commit: `golangci-lint` was pinned to v1.55.2, built with go1.22,
  whose typechecker cannot parse the go1.23 this module targets. Bumped to v1.64.8, the last v1 release.
- Two unchecked `json.Decoder.Decode` errors in the server tests, which would have reported a malformed
  body as a confusing assertion failure against the zero value.
- A deprecated `tar.TypeRegA` case in `wee backup restore`. `archive/tar` normalizes that flag before
  returning a header, so the branch was unreachable.
- Flaky `SettingsModal` secret save/clear tests, which chained three wall-clock waits and could exceed
  their budget under a loaded full-suite run.
- Two docs used `prompt` as a domain concept where the canonical term is `Context` or `inputs`.
