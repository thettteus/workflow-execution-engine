# Spec — Tool Interface & Built-in Tools

**Prefix:** `REQ-TOOL` · **Status:** STABLE (delivery M1.5; mutation classification M2.5; REQ-TOOL-10 M2.22; REQ-TOOL-11 M2.26; REQ-TOOL-12..13 M2.27) ·
**Principles:** PRIN-02, PRIN-04, PRIN-10 · **Implementation:** `core/tool/` (M1.5)

Workers invoke tools — git, filesystem, terminal, HTTP — through one simple interface. Nothing AI-specific.
Every call is schema-validated and audited; sandboxing is the default, not an option.

### REQ-TOOL-01 — Uniform, schema-validated tool calls
The engine shall invoke every tool through a single interface whose inputs and outputs are
schema-validated; an invalid call is rejected before execution.
- **Delivered by:** M1.5. **Verified by:** `tool.TestInvokeRejectsBadInputBeforeExecute`,
  `TestInvokeRejectsBadOutput`.

### REQ-TOOL-02 — Every call is an event pair
When a tool is invoked, the engine shall emit `ToolCalled` (tool, arguments) and `ToolResult` (outcome,
duration), making tool activity fully reconstructable from the log.
- **Rationale:** PRIN-02; tools are where workflows touch the world — the audit trail matters most here.
- **Delivered by:** M1.5 (`tool.Invoke`, unit-level), M1.6a (wired into the graph via `ToolExecutor`'s
  `ToolEmitter` capability — closing the M1.5 note that `tool.Invoke` was built and tested but never called
  from `core/engine`). **Verified by:** `tool.TestInvokeHappyPathEmitsEventPair`,
  `TestInvokePropagatesExecuteError` (error recorded on `ToolResult`); `engine.TestToolExecutorEmitsEventPair`
  (M1.6a, a real execution's log).

### REQ-TOOL-03 — Sandboxed by default (deny-first)
The engine shall scope the filesystem tool to the execution's working directory, gate the terminal tool
behind a per-workflow command allowlist, and gate the HTTP tool behind a per-workflow domain allowlist; a
request outside the allowlist fails the call with a distinct error — it is never silently attempted.
- **Rationale:** PRIN-10.
- **Delivered by:** M1.5. **Verified by:** `http.TestDisallowedDomainRejected` /
  `TestEmptyAllowlistDeniesAll`, `terminal.TestDisallowedCommandRejected`,
  `filesystem.TestPathTraversalRejected` / `TestSymlinkEscapeRejected`.

### REQ-TOOL-04 — Built-in set for the MVP
The engine shall ship filesystem, terminal, git, and HTTP tools (the set the flagship demo needs); custom
tools implement the same interface.
- **Delivered by:** M1.5 (filesystem, terminal, git, http). **Verified by:** per-tool test suites in
  `core/tool/*`; the flagship demo's Test Runner/Commit nodes wiring terminal/git as real graph nodes lands
  in `examples/` once the tool-backed executor exists (M1.6a); the M1.14 template gallery packages it.

The HTTP tool may apply declarative per-call URL rewrite rules before enforcing its domain allowlist, and
may fail the call on non-2xx responses when the workflow opts in. Domain-specific URL knowledge belongs in
workflow definitions, not in the HTTP tool implementation.

### REQ-TOOL-05 — Mutation classification before invocation
The built-in filesystem, terminal, git, and HTTP tools shall classify validated inputs as mutating or
read-only before invocation, so the runtime can persist an approval checkpoint before any local or remote
mutation. Filesystem writes, terminal commands, git add/commit/branch-create, and non-GET HTTP calls are
mutating; filesystem read/list/search, git status/diff/branch-list, and HTTP GET are read-only. A filesystem write
also describes the unified diff against the file as it is now, for review, unless either side is over
512 KiB or binary; resolved secret values in that diff are redacted like the rest of the payload.
- **Delivered by:** M2.5; the write diff by M2.19 (REQ-UI-30). **Verified by:** per-tool `DescribeMutation`
  coverage through `engine.TestMutatingToolPausesBeforeToolCalledUntilApproved`,
  `TestUnattendedMutationOptInBypassesApproval`, `filesystem.TestDescribeWriteCarriesTheDiffAgainstTheCurrentFile`,
  and the existing built-in tool test suites.

### REQ-TOOL-06 — Structured JSON request bodies
The HTTP tool shall accept an optional `bodyJson` object input alongside its existing string `body`, so a
workflow can send a POST request whose body mixes static JSON structure with dynamic per-field values —
without a Worker hand-assembling and escaping an entire JSON document as one string. Each leaf value inside
`bodyJson` resolves through the same whole-string placeholder mechanism every other tool input already uses
(`resolveToolInput`, ADR 0008) — no new templating engine, no string concatenation. When present, `bodyJson`
is marshaled verbatim as the request body and the tool sets `Content-Type: application/json` unless the
workflow already supplied one.
- **Rationale:** closes a real gap found wiring `pr-review-autofix`'s forge-PR path (M2.5's Change Auto-Fix
  acceptance) — GitHub's Git Data API (blob/tree/commit/ref creation) needs a JSON body carrying a dynamic
  field (e.g. file content) next to static keys (e.g. `"encoding": "utf-8"`); the prior string-only `body`
  could only ever hold one whole-string placeholder, never a composed document.
- **Delivered by:** M2.5 follow-up. **Verified by:** `http.TestBodyJSONSentAsRequestBody`,
  `TestBodyJSONSetsContentTypeWhenAbsent`, `TestBodyJSONRespectsExplicitContentType`.

### REQ-TOOL-07 — Deterministic response-field chaining
When an HTTP tool call's response body itself parses as a JSON object or array, the engine shall expose it
already-parsed as an additional `bodyJson` output field (alongside the existing raw-string `body`), so a
downstream tool node can reference an exact field (`"${node-id.bodyJson.path}"`) through the same
placeholder walker every other tool input already uses — no Worker is asked to transcribe an exact token
(a commit sha, a blob sha) between two chained API calls, which is a real risk (a single mistranscribed
hex character invalidates the whole chain) a plain string-passing Worker could not reliably avoid.
`bodyJson` is absent whenever the body isn't a JSON object/array (plain text, HTML, a bare scalar) — `body`
remains the one field every caller can always depend on.
- **Rationale:** the same `pr-review-autofix` forge-PR path as REQ-TOOL-06 needs to chain GitHub's Git Data
  API (create blob → create tree → create commit → create ref) — each step's input is the *previous* step's
  server-assigned sha, known only after that call actually runs.
- **Delivered by:** M2.5 follow-up. **Verified by:** `http.TestBodyJSONResponseFieldIsParsed`,
  `TestBodyJSONResponseAbsentForNonJSONBody`.

### REQ-TOOL-08 — Keep only named response fields
Where an HTTP call names `responseFields`, the HTTP tool shall keep only those top-level fields of a JSON
object response, in `body` and in `bodyJson`, before the output is recorded. If the response is not a JSON
object, or lacks a named field, then the call shall fail.
- **Rationale:** a context policy admits a whole artifact, so an issue's labels would reach the AI step that is
  meant to predict them (REQ-OPT-01). Dropping them before recording also keeps them out of datasets.
- **Delivered by:** M2.17. **Verified by:** `http.TestResponseFieldsKeepsOnlyWhatIsNamed`.

### REQ-TOOL-09 — Files that are not text
When a file or a response is not text, the filesystem and HTTP tools shall record its bytes unchanged, in base64,
as `contentBase64` or `bodyBase64`, with its `contentType`. Then `content` is absent and `body` is empty. Text in
any character set stays in `content` and `body`. The engine shall replace a resolved secret in base64 as it does in
text.
- **Rationale:** an output is JSON, whose strings replace the bytes of a PDF or an image, so the file was lost.
- **Limits:** the HTTP tool keeps the first 8 MiB of a response, and an AI step reads the base64 as text.
- **Delivered by:** M2.18. **Verified by:** `filesystem.TestReadBinaryFile`, `http.TestBinaryResponseKeepsItsBytes`,
  `engine.TestRedactBytesAndString`.

### REQ-TOOL-10 — Commands do not see credentials
The terminal and git tools shall start their commands without the credentials of the process that runs WEE: every
environment variable named in capitals that ends in `_KEY`, `_TOKEN`, `_AUTH_HEADER`, `_SECRET` or `_PASSWORD`. A
command shall read one only when the workflow's `wee.yaml` names it under `terminal.env`. A Git hook shall read none.
- **Rationale:** a test that a model wrote could read the key of a model provider and print it. Nothing in the
  definition said that it had access.
- **Limits:** a credential under another name, or in a file the command can open, is still readable. The isolation of
  M2.24 is about files and the network.
- **Delivered by:** M2.22. **Verified by:** `terminal.TestCommandsDoNotReadCredentials`,
  `git.TestHooksDoNotReadCredentials`.

### REQ-TOOL-11 — Search a folder of documents
Where a filesystem call has the operation `search`, the tool shall read the text documents under `path` (`.md`, `.mdx`,
`.txt`, `.rst`, `.adoc`) and return in `content` the passages that best match the words of `query`, up to
`maxCharacters` in all (16,000 when it is not given), and in `matches` how many passages matched. `query` is a text or a
list of texts, whose words count together. A passage has at most 12 lines and ends at the line that passes 1,500
characters. The headings that lead to it are above it, with its place: the file, the first line and the last one. The
words of the path and of those headings count for each passage. The tool shall not follow links, nor read hidden files or
files over 1 MiB. If the folder has no document, or `query` has no word, then the call shall fail.
- **Rationale:** a workflow that answers from documents needed a script, and so another language on the machine and
  permission to run any program written in it.
- **Limits:** alone it matches words, not meanings (REQ-TOOL-12), and it reads every document each time. An AI step
  before it can write the words that the documents may use, as Ask Your Docs does.
- **Delivered by:** M2.26. **Verified by:** `filesystem.TestSearch`, `TestSearchGivesALimitedText`,
  `TestSearchStaysInTheWorkspace`,
  `examples.TestAskYourDocsSearch`.

### REQ-TOOL-12 — Search by meaning
Where a search has `embedding`, a model as `server:model`, it shall also compare the meaning of each passage with the
first text of `query`, the question, and with the other texts of it, which can be answers. It joins these lists with the
one by words. The numbers of each passage are kept in the workspace, by its text, its folder and the model, and only a
passage that changed goes to the model again. The model shall be one of a model server on the same computer
(REQ-MODEL-08). Where the search has `questionPrefix`, that text goes before the question; the tool shall add no text of
its own. An empty `embedding` is the same as none, and then the search calls no model.
- If a model that a search names does not answer, then the call shall fail and name it. If no server lists it when the run
  starts, then the run shall not start.
- **Rationale:** [ADR 0035](../adr/0035-search-by-meaning-with-small-local-models.md). People ask with other words than
  documents use. The choice is in the workflow or in the inputs of the run, where the person sees it.
- **Limits:** the first search of a folder sends every passage to the model.
- **Delivered by:** M2.27. **Verified by:** `filesystem.TestSearchByMeaning`, `TestSearchStopsWhenAModelFails`,
  `providers.TestSearchModels`, `cmd.TestServeRefusesARunWithoutItsModels`.

### REQ-TOOL-13 — The best passages first
Where a search has `reranker`, a model as `server:model`, it shall ask it how well each of the first 40 passages answers
the question, and give them in that order. A request to a model of a search has at most 4 texts. The rules of REQ-TOOL-12
about the server, an empty value and a failure apply. It shall work without an embedding model.
- **Rationale:** a model has less to read when the right passage is near the top. The memory that a model server takes
  grows with the texts of one request: with three models loaded, oMLX went from 4.6 GB with 8 texts to 6.3 GB with 40.
  At most 4 leaves room for a larger reranker.
- **Delivered by:** M2.27. **Verified by:** `filesystem.TestSearchOrderedByAReranker`,
  `TestSearchRerankInParts`, `TestSearchStopsWhenAModelFails`, `providers.TestSearchModels`.

### REQ-TOOL-14 — The contents of a folder of documents
Where a filesystem call has the operation `contents`, the tool shall return in `content` a line for each page under
`path` that a search reads (REQ-TOOL-11), and under it a line for each of its headings, indented by the headings above
it. `matches` is the number of pages. The text has at most `maxCharacters` (16,000 when it is not given). If it does not
fit, then the tool shall leave out the deepest headings first, and after them the last pages, and `warning` says how many
pages are there. The operation reads only, so it asks for no approval.
- **Rationale:** a person's words are often not in the documents. A model that sees the names in the contents can tell
  which section is about the question, as a reader does with a book.
- **Limits:** a page without headings has only its title.
- **Delivered by:** M2.27. **Verified by:** `filesystem.TestContentsAndSections`.

### REQ-TOOL-15 — Open chosen sections
Where a search has `sections`, a text or a list, it shall give the passages of those sections first, in the order of the
list, and then what the search found, with no passage twice. A section is a page, or a page and one of its headings, as in
`docs/prices.md > Discounts`, and has the headings under it. The case of the letters does not matter. A section gives at
most a quarter of `maxCharacters`: its best passages, in the order of the page. If no section has a name of the list, then
the search shall go on and say so in `warning`. With a reranker (REQ-TOOL-13), the reranker reads the chosen sections
besides its 40 passages, and its order counts.
- **Rationale:** with the right section chosen, 28 of 29 tuning questions had their passage among the first three, and by
  words alone 6. No model of a search was used. A small model often chooses a wrong section, so a reranker decides when
  there is one.
- **Delivered by:** M2.27. **Verified by:** `filesystem.TestContentsAndSections`, `TestSearchReranksChosenSections`.

### REQ-TOOL-16 — Read on after a search
Where a search has `skip`, the `content` of an earlier search, it shall leave out every passage whose place is in that
text, also in a chosen section.
- **Rationale:** asked to choose other sections for a second try, a small model chose the same ones 4 times of 4. The
  workflow makes sure of it instead.
- **Delivered by:** M2.27. **Verified by:** `filesystem.TestContentsAndSections`.

### REQ-TOOL-17 — What the record says and the next step does not get
A tool may add facts about a call to its `ToolResult` event, under `record`. They shall not be in the output, so no step
reads them and they cost no tokens. They shall be there also when the call fails, with the values of secrets hidden as in
the rest of the event.
- **Rationale:** PRIN-02. How a result was made is for the person who checks it.
- **Delivered by:** M2.27. **Verified by:** `tool.TestANoteIsInTheRecordAndNotInTheOutput`,
  `engine.TestRedactBytesAndString`.

### REQ-TOOL-18 — How a search went
The record of a search shall have the number of passages in the folder, each model that it called with its requests, its
texts, the passages that an earlier search had already sent and the time, and for each passage that it gave: its place,
its headings, what brought it (`section`, `words`, `meaning`) and the score of the reranker.
- **Rationale:** [ADR 0035](../adr/0035-search-by-meaning-with-small-local-models.md). When an answer is wrong, the person
  sees if the right passage was missing, or was there and was not used.
- **Delivered by:** M2.27. **Verified by:** `filesystem.TestSearchByMeaning`, `TestSearchOrderedByAReranker`,
  `TestSearchStopsWhenAModelFails`.
