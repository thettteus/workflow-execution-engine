// The transport half of the live view: connect to `wee serve`'s WebSocket
// endpoint and fold frames through core/live's reducer. This is the only
// module that touches WebSocket/fetch directly — core/live.ts stays framework-
// and browser-API-free so the fold itself is unit-tested without a server
// (ADR 0010, github.com/coder/websocket on the server side).

import type { Audit, BranchWatch, ExecutionSummary, ImportedTemplate, LibraryEntry, LibraryRunSetup, Settings, Template, WatchEvent } from './core/audit'
import type { RaisedLimits } from './core/budget'
import type { WFEvent } from './core/live'
import type { ModelRef, Workflow, Worker } from './core/model'

export interface WatchHandlers {
  onEvent: (ev: WFEvent) => void
  onWords?: (words: StepWords) => void
  /** Called once the connection closes — either the server closed it on the
   *  execution's terminal event, or the connection dropped. Unlike
   *  EventSource, a browser WebSocket never auto-reconnects, so onDone always
   *  means "watching has stopped," not "reconnecting" (a disclosed regression
   *  from ADR 0009's SSE choice, accepted in ADR 0010). */
  onDone: () => void
}

export interface WatchOptions {
  baseUrl?: string
  /** Injectable for tests; defaults to the browser global. */
  WebSocketImpl?: typeof WebSocket
}

/** StepWords is what a step's model has written so far: the end of it, and how
 *  long all of it is. It is not an event, and no log has it (REQ-RUNTIME-12). */
export interface StepWords {
  type: 'StepWriting'
  nodeId: string
  text: string
  thinking: string
  chars: number
}

/** watchExecution opens the WebSocket stream for one execution id and returns
 *  a disposer that closes it. onDone fires once, when the connection closes
 *  for any reason (the server closes cleanly after ExecutionFinished —
 *  core/server/server.go). */
export function watchExecution(execId: string, handlers: WatchHandlers, opts: WatchOptions = {}): () => void {
  const WS = opts.WebSocketImpl ?? WebSocket
  const url = `${toWsUrl(opts.baseUrl ?? '')}/api/executions/${encodeURIComponent(execId)}/events?words=1`
  const ws = new WS(url)

  ws.onmessage = (m: MessageEvent<string>) => {
    try {
      const frame = JSON.parse(m.data) as WFEvent | StepWords
      if (frame.type === 'StepWriting') handlers.onWords?.(frame)
      else handlers.onEvent(frame)
    } catch {
      // A malformed frame is dropped, not fatal — the stream continues.
    }
  }
  ws.onclose = () => handlers.onDone()

  return () => ws.close()
}

/** toWsUrl rewrites an http(s) base URL to its ws(s) equivalent — the browser
 *  WebSocket constructor requires an absolute ws:// or wss:// URL and, unlike
 *  EventSource/fetch, rejects a relative path outright. Already-ws(s) or empty
 *  strings (test-only, always paired with an injected WebSocketImpl) pass
 *  through unchanged. */
function toWsUrl(baseUrl: string): string {
  if (baseUrl.startsWith('https://')) return `wss://${baseUrl.slice('https://'.length)}`
  if (baseUrl.startsWith('http://')) return `ws://${baseUrl.slice('http://'.length)}`
  return baseUrl
}

export interface RunResponse {
  executionId: string
}

/** RunModel is the model chosen for a run (REQ-MODEL-07): the provider (a model
 *  connection id or a built-in provider) and model that every AI step calls. */
export interface RunModel extends ModelRef {
  /** Only for the steps that name none; the others keep theirs. */
  keepStepModels?: boolean
}

/** startRun POSTs /api/run and returns the new execution id. workflow is a path
 *  resolved against the server's --dir (cli/cmd/serve.go), not an arbitrary
 *  client-side path — the server returns 400 if it can't be loaded. inputs
 *  supplies values for the workflow's declared Inputs (REQ-INPUT-01); omit or
 *  pass undefined for a workflow with none. model, when set, runs every Worker
 *  on that one model. */
export async function startRun(
  baseUrl: string,
  workflow: string,
  inputs?: Record<string, string>,
  model?: RunModel,
): Promise<string> {
  const data = await requestJSON<RunResponse>(baseUrl, 'POST', '/api/run', {
    workflow,
    ...(inputs && Object.keys(inputs).length > 0 ? { inputs } : {}),
    ...(model ? { model } : {}),
  })
  return data.executionId
}

/** fetchCommand asks for the `wee run` command equal to this run, without
 *  starting it. */
export async function fetchCommand(
  baseUrl: string,
  workflow: string,
  inputs: Record<string, string>,
  model?: RunModel,
): Promise<string> {
  const data = await requestJSON<{ command: string }>(
    baseUrl,
    'POST',
    '/api/run/command',
    { workflow, inputs, model },
  )
  return data.command
}

/** fetchRunCommand asks for the `wee run` command that repeats a recorded run. */
export async function fetchRunCommand(
  baseUrl: string,
  executionId: string,
): Promise<string> {
  const data = await requestJSON<{ command: string }>(
    baseUrl,
    'GET',
    `/api/executions/${encodeURIComponent(executionId)}/command`,
  )
  return data.command
}

export interface LocalModelServer {
  id: string
  label: string
  baseUrl: string
  models: string[]
  /** Models that help a search of documents, told apart by their names. */
  embeddings?: string[]
  rerankers?: string[]
}

export function fetchLocalModels(baseUrl: string): Promise<LocalModelServer[]> {
  return requestJSON(baseUrl, 'GET', '/api/models/local')
}

/** fetchConnectionModels GETs /api/connections/{id}/models: the model ids a
 *  saved OpenAI-compatible connection's server lists (REQ-MODEL-06). */
export async function fetchConnectionModels(baseUrl: string, connectionId: string): Promise<string[]> {
  const path = `/api/connections/${encodeURIComponent(connectionId)}/models`
  return (await requestJSON<{ models: string[] }>(baseUrl, 'GET', path)).models
}

/** fetchAudit GETs /api/executions/{id}: the frozen Workflow/Workers plus every
 *  node's outcome and artifact bytes (core/server.Audit) — the Inspector's
 *  source for Contract/resolved-context/artifact-content, distinct from the
 *  evolving status the live WebSocket stream feeds (core/live.ts). Works for
 *  an in-flight execution too (snapshot.json is written before any node runs),
 *  though not-yet-finished nodes carry no artifact content yet. */
export async function fetchAudit(baseUrl: string, execId: string): Promise<Audit> {
  return requestJSON(baseUrl, 'GET', `/api/executions/${encodeURIComponent(execId)}`)
}

/** fetchExecutions GETs /api/executions: every recorded and in-flight
 *  execution's summary (core/server.ExecutionSummary) — the history table's
 *  (M1.14) source, newest first (the server's own ordering). */
export async function fetchExecutions(baseUrl: string): Promise<ExecutionSummary[]> {
  return requestJSON(baseUrl, 'GET', '/api/executions')
}

/** fetchTemplates GETs /api/templates: every `wee export` bundle the server's
 *  --templates directory holds (M1.14's gallery source). Empty (not an
 *  error) when the server wasn't started with --templates. */
export async function fetchTemplates(baseUrl: string): Promise<Template[]> {
  return requestJSON(baseUrl, 'GET', '/api/templates')
}

/** fetchRecording GETs the recorded run of a template, which the server checks
 *  first. It has the shape of a run's audit, but the server has no such run. */
export async function fetchRecording(baseUrl: string, name: string): Promise<Audit> {
  return requestJSON(baseUrl, 'GET', `/api/templates/${encodeURIComponent(name)}/recording`)
}

/** importTemplate POSTs /api/templates/{name}/import: unpacks the bundle under
 *  the server workspace state dir and returns a workflow path POST /api/run can
 *  resolve, plus the workflow itself. */
export async function importTemplate(baseUrl: string, name: string): Promise<ImportedTemplate> {
  return requestJSON(baseUrl, 'POST', `/api/templates/${encodeURIComponent(name)}/import`)
}

/** fetchWorkerVersions GETs /api/workers/{id}: every version of that Worker
 *  found on disk, oldest first (M1.14c) — the in-UI editor's source for both
 *  "what does this node's own version look like right now" and the
 *  version-history picker. dir scopes the scan to wherever the currently
 *  open workflow's sibling *.worker.yaml files actually live (a template
 *  import nests them under a subdirectory; a plain file import doesn't). */
export async function fetchWorkerVersions(baseUrl: string, id: string, dir: string): Promise<Worker[]> {
  const path = `/api/workers/${encodeURIComponent(id)}?dir=${encodeURIComponent(dir)}`
  // The server sends null when the AI step has no saved version yet.
  return (await requestJSON<{ versions: Worker[] | null }>(baseUrl, 'GET', path)).versions ?? []
}

/** saveWorker POSTs /api/workers: writes the edited Worker as a new version
 *  (the server ignores whatever Version is on `worker` and computes the next
 *  patch bump itself) and returns the saved copy, version included — the
 *  caller re-points the editing node's `worker` ref at it. */
export async function saveWorker(baseUrl: string, worker: Worker, dir: string): Promise<Worker> {
  return (await requestJSON<{ worker: Worker }>(baseUrl, 'POST', '/api/workers', { worker, dir })).worker
}

/** fetchSecretsStatus GETs /api/secrets: which of the named env vars are
 *  currently set on the server process — never the values themselves (M1.14e).
 *  The Settings panel uses this to render "● set" / "○ not set" per field. */
export async function fetchSecretsStatus(baseUrl: string, names: string[]): Promise<Record<string, boolean>> {
  return requestJSON(baseUrl, 'GET', `/api/secrets?names=${encodeURIComponent(names.join(','))}`)
}

/** setSecret POSTs /api/secrets: applies name=value to the server process's
 *  own environment, in memory only — never written to disk (owner-confirmed
 *  2026-07-20). Takes effect starting with the next run; nothing already
 *  running is affected. */
export async function setSecret(baseUrl: string, name: string, value: string): Promise<void> {
  await requestJSON(baseUrl, 'POST', '/api/secrets', { name, value })
}

/** unsetSecret DELETEs /api/secrets?name=...: clears a previously set env var. */
export async function unsetSecret(baseUrl: string, name: string): Promise<void> {
  await requestJSON(baseUrl, 'DELETE', `/api/secrets?name=${encodeURIComponent(name)}`)
}

// --- Run controls (M2.2, REQ-CTRL-03) ---

/** cancelExecution POSTs /api/executions/{id}/cancel: cancels an in-flight run.
 *  The server cancels the run's context (REQ-RUNTIME-05); the run finalizes as
 *  cancelled and the live stream closes. A 409 means it was not running. */
export async function cancelExecution(baseUrl: string, id: string): Promise<void> {
  await requestJSON(baseUrl, 'POST', `/api/executions/${encodeURIComponent(id)}/cancel`)
}

/** retryExecution POSTs /api/executions/{id}/retry: resumes the SAME execution,
 *  reusing completed nodes and re-running the rest. With `from`, that node and
 *  its downstream re-run too (retry-from-node). `budget` gives a run that stopped
 *  at a limit a higher one (REQ-BUDGET-06). Returns the same id it acts on. */
export async function retryExecution(
  baseUrl: string,
  id: string,
  from?: string,
  budget?: RaisedLimits,
): Promise<string> {
  const path = `/api/executions/${encodeURIComponent(id)}/retry`
  return (await requestJSON<RunResponse>(baseUrl, 'POST', path, { from, budget })).executionId
}

/** reexecuteExecution POSTs /api/executions/{id}/reexecute: re-runs the frozen
 *  workflow as a NEW execution (cache reuses unchanged nodes). Returns the new
 *  execution id to watch. */
export async function reexecuteExecution(baseUrl: string, id: string): Promise<string> {
  const path = `/api/executions/${encodeURIComponent(id)}/reexecute`
  return (await requestJSON<RunResponse>(baseUrl, 'POST', path)).executionId
}

export interface CacheClearRequest {
  all?: boolean
  keys?: string[]
  executionId?: string
  nodeId?: string
}

/** clearCache POSTs /api/cache/clear: clears everything (`all`), specific keys,
 *  or the keys a given execution (optionally one node) recorded. Returns how
 *  many entries were removed. */
export async function clearCache(baseUrl: string, req: CacheClearRequest): Promise<number> {
  return (await requestJSON<{ removed: number }>(baseUrl, 'POST', '/api/cache/clear', req)).removed
}

/** Approves what waits at a checkpoint, or the text a person made of it: the
 *  server puts that text in the AI step's output (ADR 0026). With `remember`,
 *  the step may do the same in later runs without asking (ADR 0027). */
export async function approveExecution(
  baseUrl: string,
  id: string,
  checkpoint: string,
  edit?: string,
  remember?: boolean,
): Promise<void> {
  await requestJSON(baseUrl, 'POST', `${approvalPath(id, checkpoint)}/approve`, { edit, remember })
}

/** Takes back an approval that answers in later runs: the next one asks. */
export async function askAgain(baseUrl: string, workflowId: string, key: string): Promise<void> {
  await requestJSON(baseUrl, 'DELETE', `/api/workflows/${encodeURIComponent(workflowId)}/standing/${key}`)
}

export async function rejectExecution(
  baseUrl: string,
  id: string,
  checkpoint: string,
  reason = '',
): Promise<void> {
  await requestJSON(baseUrl, 'POST', `${approvalPath(id, checkpoint)}/reject`, reason ? { reason } : {})
}

/** requestChanges sends a reviewer's feedback; the server re-runs the Worker
 *  that produced the proposal (ADR 0019). */
export async function requestChanges(baseUrl: string, id: string, checkpoint: string, feedback: string): Promise<void> {
  await requestJSON(baseUrl, 'POST', `${approvalPath(id, checkpoint)}/request-changes`, { feedback })
}

/** ApprovalInfo is the server's view of one checkpoint: which Worker a change
 *  request re-runs, how many requests remain, which Worker's text a person may
 *  change before approving, and a key when the approval can also answer in later
 *  runs. */
export interface ApprovalInfo {
  checkpointId: string
  nodeId: string
  status: string
  revise?: string
  roundsLeft: number
  edit?: string
  standingKey?: string
}

export async function fetchApprovals(baseUrl: string, id: string): Promise<ApprovalInfo[]> {
  return requestJSON(baseUrl, 'GET', `/api/executions/${encodeURIComponent(id)}/approvals`)
}

/** bundleUrl is the GET download URL for an execution's portable bundle (tar) —
 *  used as an anchor href so the browser downloads it directly. */
export function bundleUrl(baseUrl: string, id: string): string {
  return `${baseUrl}/api/executions/${encodeURIComponent(id)}/bundle`
}

/** The text of a file of the project, by the rules of what the assistant may
 *  read. */
export async function fetchProjectFile(baseUrl: string, name: string, libraryId?: string): Promise<string> {
  const query = new URLSearchParams({ name, ...(libraryId && { libraryId }) })
  return (await requestJSON<{ text: string }>(baseUrl, 'GET', `/api/author/file?${query}`)).text
}

// --- Testing one step (REQ-CTRL-10, ADR 0022) ---

/** What a test of one step will use, before it runs. */
export interface StepTestPlan {
  /** The run the results of the steps before it come from. */
  source?: string
  startedAt?: string
  /** Set for an AI step; `tool` for the others. */
  model?: string
  tool?: string
  maxCostUsd?: number
}

const stepTestPath = (workflowId: string, step: string) =>
  `/api/workflows/${encodeURIComponent(workflowId)}/steps/${encodeURIComponent(step)}/test`

/** Refused with the reason when the step cannot be tested now. */
export function fetchStepTestPlan(baseUrl: string, workflowId: string, step: string): Promise<StepTestPlan> {
  return requestJSON(baseUrl, 'GET', stepTestPath(workflowId, step))
}

/** startStepTest runs one step of the saved version alone. Returns the run. */
export async function startStepTest(baseUrl: string, workflowId: string, step: string): Promise<string> {
  return (await requestJSON<RunResponse>(baseUrl, 'POST', stepTestPath(workflowId, step))).executionId
}

export function fetchProgress(baseUrl: string, id: string): Promise<{ state: string; running: boolean }> {
  return requestJSON(baseUrl, 'GET', `/api/executions/${encodeURIComponent(id)}/progress`)
}

// --- What the assistant keeps in the project (REQ-AUTHOR-12, ADR 0033) ---

/** One file, with the version it was read at. */
export interface KeptFile<T> {
  id: string
  rev: string
  value: T
}

export function fetchKept<T>(baseUrl: string, kind: 'conversations' | 'notes'): Promise<KeptFile<T>[]> {
  return requestJSON(baseUrl, 'GET', `/api/assistant/${kind}`)
}

/** saveKept writes one file and returns its new version. It is refused with 409
 *  when the file changed since `rev`. `leaving` lets it finish after the page
 *  closes. */
export async function saveKept(baseUrl: string, kind: 'conversations' | 'notes', { id, rev, value }: KeptFile<unknown>, leaving = false): Promise<string> {
  const res = await request(baseUrl, 'PUT', `/api/assistant/${kind}/${id}`, { rev, value }, undefined, undefined, leaving || undefined)
  return ((await res.json()) as { rev: string }).rev
}

export function deleteKept(baseUrl: string, kind: 'conversations' | 'notes', id: string): Promise<void> {
  return requestJSON(baseUrl, 'DELETE', `/api/assistant/${kind}/${id}`)
}

// --- Durable settings (M2.2, REQ-CTRL-05) ---

/** fetchSettings GETs /api/settings: the durable, non-secret control-plane
 *  config. Never returns a secret value. */
export async function fetchSettings(baseUrl: string): Promise<Settings> {
  return requestJSON(baseUrl, 'GET', '/api/settings')
}

/** saveSettings PUTs /api/settings and returns the persisted copy. Any secret
 *  value sent is dropped server-side (the Settings type has no field for one). */
export async function saveSettings(baseUrl: string, settings: Settings): Promise<Settings> {
  return requestJSON(baseUrl, 'PUT', '/api/settings', settings)
}

/** request sends one API call and turns a refusal into an error that says why,
 *  with its HTTP status. */
async function request(baseUrl: string, method: string, path: string, body?: unknown, signal?: AbortSignal, accept?: string, keepalive?: boolean): Promise<Response> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (accept) headers.Accept = accept
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: Object.keys(headers).length ? headers : undefined,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    keepalive,
  }).catch((problem: unknown) => {
    // All a browser says is "Failed to fetch".
    if (problem instanceof TypeError)
      throw new Error('The wee server did not answer. Check that it is running, then try again.')
    throw problem
  })
  if (!res.ok) {
    throw Object.assign(
      new Error((await res.text()).trim() || `${method} ${path} failed: ${res.status}`),
      { status: res.status },
    )
  }
  if (res.headers.get('Content-Type')?.toLowerCase().includes('text/html')) {
    throw new Error('The server returned the WEE page for an API request. Restart wee serve with the current build and refresh.')
  }
  return res
}

async function requestJSON<T>(baseUrl: string, method: string, path: string, body?: unknown): Promise<T> {
  // An empty body (a 202 or 204 with nothing to say) resolves to undefined.
  const text = await (await request(baseUrl, method, path, body)).text()
  return (text ? JSON.parse(text) : undefined) as T
}

function approvalPath(id: string, checkpoint: string): string {
  return `/api/executions/${encodeURIComponent(id)}/approvals/${encodeURIComponent(checkpoint)}`
}

/** fetchLibrary GETs /api/workflows: saved workflows, most recently changed first. */
export function fetchLibrary(baseUrl: string): Promise<LibraryEntry[]> {
  return requestJSON(baseUrl, 'GET', '/api/workflows')
}

/** What a workflow's tool steps may reach (REQ-CTRL-09). */
export interface ToolAccess {
  workspaceRoot: string
  configFile: string
  commands: string[]
  hosts: string[]
  timeoutMs: number
}

export function createLibraryWorkflow(baseUrl: string, name: string, workflow: Workflow): Promise<LibraryEntry> {
  return requestJSON(baseUrl, 'POST', '/api/workflows', { name, workflow })
}

/** fetchLibraryWorkflow GETs /api/workflows/{id}: the entry and its current definition. */
export function saveLibraryWorkflow(baseUrl: string, id: string, workflow: Workflow, expectedHash?: string): Promise<LibraryEntry> {
  return requestJSON(baseUrl, 'PUT', `/api/workflows/${encodeURIComponent(id)}`, { workflow, expectedHash })
}

export function fetchLibraryWorkflow(baseUrl: string, id: string): Promise<{ entry: LibraryEntry; workflow: Workflow; access?: ToolAccess }> {
  return requestJSON(baseUrl, 'GET', `/api/workflows/${encodeURIComponent(id)}`)
}

/** fetchLibraryVersion GETs /api/workflows/{id}/versions/{hash}: the workflow as it was saved then. */
export async function fetchLibraryVersion(baseUrl: string, id: string, hash: string): Promise<Workflow> {
  const path = `/api/workflows/${encodeURIComponent(id)}/versions/${hash}`
  return (await requestJSON<{ workflow: Workflow }>(baseUrl, 'GET', path)).workflow
}

/** restoreLibraryVersion makes an earlier version the current one, as a new entry
 *  of the history. It is refused with 409 when `expectedHash` is not the current
 *  version any more. */
export function restoreLibraryVersion(baseUrl: string, id: string, hash: string, expectedHash: string): Promise<LibraryEntry> {
  return requestJSON(baseUrl, 'POST', `/api/workflows/${encodeURIComponent(id)}/versions/${hash}/restore`, { expectedHash })
}

export function renameLibraryWorkflow(baseUrl: string, id: string, name: string): Promise<LibraryEntry> {
  return requestJSON(baseUrl, 'POST', `/api/workflows/${encodeURIComponent(id)}/rename`, { name })
}

export function duplicateLibraryWorkflow(baseUrl: string, id: string, name: string): Promise<LibraryEntry> {
  return requestJSON(baseUrl, 'POST', `/api/workflows/${encodeURIComponent(id)}/duplicate`, { name })
}

/** deleteLibraryWorkflow removes the saved workflow. Its recorded runs stay. */
export function deleteLibraryWorkflow(baseUrl: string, id: string): Promise<void> {
  return requestJSON(baseUrl, 'DELETE', `/api/workflows/${encodeURIComponent(id)}`)
}

export function saveLibraryRunSetup(baseUrl: string, id: string, setup: LibraryRunSetup): Promise<LibraryEntry> {
  return requestJSON(baseUrl, 'PUT', `/api/workflows/${encodeURIComponent(id)}/run-setup`, setup)
}

export interface NewBranchWatch {
  repo: string
  event?: WatchEvent
  branch?: string
  workflow: string
  input: string
  connection?: string
  dailyBudgetUsd?: number
  skipDraft?: boolean
  skipBots?: boolean
  skipDocsOnly?: boolean
  maxDiffLines?: number
  explorationFraction?: number
}

/** fetchWatches GETs /api/watches: every watch with its ledger. */
export function fetchWatches(baseUrl: string): Promise<BranchWatch[]> {
  return requestJSON(baseUrl, 'GET', '/api/watches')
}

/** createWatch POSTs /api/watches; the server checks GitHub once and
 *  returns the baseline or the reason it could not read it. */
export function createWatch(baseUrl: string, watch: NewBranchWatch): Promise<BranchWatch> {
  return requestJSON(baseUrl, 'POST', '/api/watches', watch)
}

export function updateWatch(
  baseUrl: string,
  id: string,
  patch: { paused?: boolean; dailyBudgetUsd?: number },
): Promise<BranchWatch> {
  return requestJSON(baseUrl, 'PATCH', `/api/watches/${encodeURIComponent(id)}`, patch)
}

export function deleteWatch(baseUrl: string, id: string): Promise<void> {
  return requestJSON(baseUrl, 'DELETE', `/api/watches/${encodeURIComponent(id)}`)
}

/** checkWatch asks the server to poll the branch now. */
export function checkWatch(baseUrl: string, id: string): Promise<BranchWatch> {
  return requestJSON(baseUrl, 'POST', `/api/watches/${encodeURIComponent(id)}/check`)
}

// ---- Evaluations (REQ-ROUTE-13): the same evaluator as `wee eval`. ----

/** EvalSource is an AI step the workspace can evaluate (core/eval.Source). */
export interface EvalSource {
  worker: string
  invocations: number
  inputs: number
  references: string[]
  fields: string[]
  /** The fields holding one value, the ones two answers can be equal on. */
  comparable?: string[]
  /** The step definition's own description of its job. */
  objective?: string
  /** Where it ran, as "workflow / node". */
  steps?: string[]
}

export interface EvalRequest {
  worker: string
  reference?: string
  candidates: string[]
  agree: string[]
  executions?: string[]
  maxCostUsd: number
}

/** EvalRow is one (case, candidate) result (core/eval.Row). */
export interface EvalRow {
  executionId: string
  node: string
  reference: string
  referenceHash: string
  provider: string
  model: string
  status: 'passed' | 'contract_violation' | 'error'
  error?: string
  outputHash?: string
  referenceValues?: unknown[]
  values?: unknown[]
  agree: boolean
  costUsd: number
  tokens: number
  latencyMs: number
}

export interface EvalScore {
  provider: string
  model: string
  n: number
  errors?: number
  passRate: number
  agreement: number
  agreementLow: number
  agreementHigh: number
  meanCostUsd: number
  meanLatencyMs: number
  tokens: number
  casesNeeded: number
}

/** EvalReport is a saved `wee eval` report (core/eval.Report). */
export interface EvalReport {
  id: string
  worker: string
  createdAt: string
  agree: string[]
  maxCostUsd: number
  spentUsd: number
  referenceCostUsd?: number
  reference: string
  executions?: string[]
  minPassRate: number
  minAgreement: number
  cases: number
  partial: boolean
  cancelled?: boolean
  notRun?: number
  skipped?: { executionId: string; node: string; reason: string }[]
  scores: EvalScore[]
  rows: EvalRow[]
  recommendation: string
  /** The recorded inputs of each case's run, by execution id (added by the server). */
  runs?: Record<string, Record<string, unknown> | null>
  /** Each full answer, reference and candidate, by artifact hash (added by the server). */
  outputs?: Record<string, unknown>
  annotations?: EvalAnnotation[]
}

/** Independent human evidence for one recorded input. */
export interface EvalAnnotation {
  executionId: string
  node: string
  caseId?: string
  group: string
  cohort: string
  expected: 'A' | 'B' | 'C'
  source: 'human' | 'fixture' | 'reviewed-teacher'
  reason: string
  finding?: string
  diffHunk?: string
  observed?: Record<string, 'A' | 'B' | 'C'>
}

export type EvalJobState = 'running' | 'done' | 'partial' | 'cancelled' | 'interrupted' | 'failed'

export interface EvalJob {
  id: string
  state: EvalJobState
  request: EvalRequest
  startedAt: string
  finishedAt?: string
  done: number
  total: number
  spentUsd: number
  rows: EvalRow[] | null
  reportId?: string
  error?: string
}

export interface EvalReportSummary {
  id: string
  worker: string
  createdAt: string
  reference: string
  candidates: string[]
  results: {
    candidate: string
    cases: number
    agreed: number
    agreementLow?: number
    agreementHigh?: number
    meanLatencyMs?: number
    meanCostUsd?: number
  }[]
  cases: number
  spentUsd: number
  referenceCostUsd?: number
  reviewedCases?: number
  maxCostUsd: number
  partial: boolean
  cancelled?: boolean
  minAgreement?: number
  recommendation: string
}

export function fetchEvalSources(baseUrl: string): Promise<EvalSource[]> {
  return requestJSON(baseUrl, 'GET', '/api/evals/sources')
}

export function fetchEvalHistory(baseUrl: string): Promise<{ jobs: EvalJob[]; reports: EvalReportSummary[] }> {
  return requestJSON(baseUrl, 'GET', '/api/evals')
}

export function startEval(baseUrl: string, req: EvalRequest): Promise<EvalJob> {
  return requestJSON(baseUrl, 'POST', '/api/evals', req)
}

export function fetchEvalJob(baseUrl: string, id: string): Promise<EvalJob> {
  return requestJSON(baseUrl, 'GET', `/api/evals/jobs/${encodeURIComponent(id)}`)
}

export function cancelEval(baseUrl: string, id: string): Promise<void> {
  return requestJSON(baseUrl, 'POST', `/api/evals/jobs/${encodeURIComponent(id)}/cancel`)
}

/** fetchEvalReport fills what a report saved by an earlier version, or stopped
 *  before any answer, leaves out. */
export async function fetchEvalReport(baseUrl: string, id: string): Promise<EvalReport> {
  const report = await requestJSON<EvalReport>(baseUrl, 'GET', `/api/evals/reports/${encodeURIComponent(id)}`)
  // Earlier versions recorded only whether the answers matched. The answers
  // themselves say what each model chose.
  const chosen = (hash?: string) => {
    const output = hash ? report.outputs?.[hash] : undefined
    const values = (report.agree ?? []).map((path) =>
      path.split('.').reduce<unknown>(
        (value, key) => (value as Record<string, unknown> | null | undefined)?.[key],
        output,
      ),
    )
    return values.some((value) => value === undefined) || values.length === 0 ? undefined : values
  }
  const rows = (report.rows ?? []).map((row) => ({
    ...row,
    referenceValues: row.referenceValues ?? chosen(row.referenceHash),
    values: row.values ?? chosen(row.outputHash),
  }))
  return {
    ...report,
    rows,
    reference: report.reference ?? rows[0]?.reference ?? 'the original model',
    minPassRate: report.minPassRate ?? 0.9,
    minAgreement: report.minAgreement ?? 0.8,
  }
}

export function fetchEvalLabeledReport(baseUrl: string, id: string): Promise<unknown> {
  return requestJSON(baseUrl, 'GET', `/api/evals/reports/${encodeURIComponent(id)}/labeled`)
}

export function saveEvalAnnotation(
  baseUrl: string,
  reportId: string,
  annotation: EvalAnnotation,
): Promise<EvalAnnotation[]> {
  return requestJSON(
    baseUrl,
    'PUT',
    `/api/evals/reports/${encodeURIComponent(reportId)}/annotations`,
    annotation,
  )
}

/** Dataset mirrors core/eval.Dataset (REQ-DATA-01). */
export interface Dataset {
  id: string
  worker: string
  groupInput?: string
}

export type DatasetDecision = 'approve' | 'reject' | 'correct'

/** DatasetReview mirrors core/eval.Review: one appended human decision. */
export interface DatasetReview {
  exampleId: string
  decision: DatasetDecision
  reason?: string
  correctedOutputHash?: string
  at: string
}

/** DatasetExample mirrors core/server.datasetExample: an example with its
 *  content, base64 as NodeRecord carries it; absent when no longer stored. */
export interface DatasetExample {
  id: string
  executionId: string
  node: string
  worker: string
  provider?: string
  model?: string
  inputHashes: string[]
  outputHash: string
  startedAt: string
  group: string
  duplicates?: { executionId: string; node: string }[]
  review?: DatasetReview
  inputContent: (string | null)[]
  outputContent?: string
  correctedContent?: string
}

export type DatasetSplit = 'train' | 'validation' | 'test'

/** DatasetVersion mirrors core/eval.DatasetVersion: a frozen manifest. */
export interface DatasetVersion {
  datasetId: string
  version: number
  worker: string
  ratios: { validation: number; test: number }
  createdAt: string
  rows: {
    exampleId: string
    executionId: string
    node: string
    group: string
    split: DatasetSplit
    provider: string
    model: string
    reviewDecision: DatasetDecision
  }[]
  duplicates: { exampleId: string; invocations: { executionId: string; node: string }[] }[]
  excluded: { rejected: number; unreviewed: number }
  digest: string
}

export function fetchDatasets(baseUrl: string): Promise<Dataset[]> {
  return requestJSON(baseUrl, 'GET', '/api/datasets')
}

export function fetchDatasetExamples(baseUrl: string, id: string): Promise<DatasetExample[]> {
  return requestJSON(baseUrl, 'GET', `/api/datasets/${encodeURIComponent(id)}/examples`)
}

export function reviewDatasetExample(
  baseUrl: string,
  id: string,
  exampleId: string,
  review: { decision: DatasetDecision; reason?: string; corrected?: string },
): Promise<DatasetReview> {
  return requestJSON(
    baseUrl,
    'POST',
    `/api/datasets/${encodeURIComponent(id)}/examples/${encodeURIComponent(exampleId)}/review`,
    review,
  )
}

export function fetchDatasetVersions(baseUrl: string, id: string): Promise<DatasetVersion[]> {
  return requestJSON(baseUrl, 'GET', `/api/datasets/${encodeURIComponent(id)}/versions`)
}

export function freezeDataset(
  baseUrl: string,
  id: string,
  ratios: { validation: number; test: number },
): Promise<DatasetVersion> {
  return requestJSON(baseUrl, 'POST', `/api/datasets/${encodeURIComponent(id)}/versions`, ratios)
}

/** AuthorChange is one difference between a draft and its base (REQ-AUTHOR-02). */
export interface AuthorChange {
  op: 'added' | 'removed' | 'changed'
  target: string
  concern?: 'budget' | 'tool' | 'approval' | 'model'
  detail?: string
  /** The AI step's own text, when that is what changed. */
  before?: string[]
  after?: string[]
}

export interface AuthorProvenance {
  connection?: string
  provider: string
  model: string
  attempts: number
  inputTokens: number
  outputTokens: number
  /** The part of inputTokens the provider had from an earlier call, for less. */
  cachedTokens?: number
  costUsd: number
  baseHash?: string
  descriptionHash: string
  /** What the model read in the project, by name. */
  opened?: string[]
  /** A person changed the draft before saving it. */
  edited?: boolean
}

export interface AuthorBundle {
  workflow: Workflow
  workers: Worker[]
}

export interface AuthorDraft {
  /** What the model says about the draft, or its answer to a question. */
  reply?: string
  /** The model only replied; the draft is what it started from. */
  unchanged?: boolean
  /** What the model needs to know before it drafts, with answers to choose from. */
  ask?: { question: string; options: string[] }
  /** A note it suggests for the project. Only the person keeps one. */
  remember?: string
  draft?: AuthorBundle
  problems?: string[]
  changes?: AuthorChange[]
  provenance: AuthorProvenance
  /** The saved version it changes, to compare with. */
  base?: AuthorBundle
  baseHash?: string
}

export interface AuthorRequest {
  description: string
  provider: string
  model: string
  maxTokens: number
  libraryId?: string
  /** The one step that may change. */
  step?: string
  /** An unsaved draft to keep revising, and the saved version it is based on. */
  draft?: AuthorBundle
  baseHash?: string
  /** AI steps changed on screen and not saved, for the model to start from. */
  edits?: { step: string; worker: Worker }[]
  /** What else the person is looking at. */
  context?: { name: string; content: string }[]
  /** Lets the model read the project first. The server also checks the person's
   *  saved permission for this provider (ADR 0032). */
  look?: boolean
  /** What earlier requests opened, to open again as it is now. */
  known?: { open: string; name?: string }[]
  /** A person reads the answer: the model may ask, and suggest a note. */
  talks?: boolean
}

/** One thing the assistant asked to read, and what came of it. */
export interface OpenedThing {
  name: string
  /** What to ask for to open it again. */
  of?: { open: string; name?: string }
  bytes?: number
  /** It got only the start. */
  cut?: boolean
  /** Why it was not opened. */
  refused?: string
}

/** One thing the server did while drafting (core/author.Progress). Tokens and
 *  cost add up over the attempts. */
export interface AuthorProgress {
  kind: 'sent' | 'thinking' | 'text' | 'answered' | 'opened' | 'checked'
  attempt: number
  attempts: number
  /** sent: exactly what the model receives. */
  messages?: { role: string; content: string }[]
  /** thinking, text: the next words. */
  text?: string
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
  costUsd?: number
  /** opened: what the model asked to read before it answers. sent: what is known
   *  from earlier requests. */
  opened?: OpenedThing[]
  /** opened: what the model says it will do. */
  plan?: string[]
  /** sent: how much there is of each part. */
  parts?: { name: string; bytes: number }[]
  /** checked: what goes back to the model. None means the draft passed. */
  problems?: string[]
}

/** draftWorkflow POSTs /api/author: a model drafts a workflow, or revises the
 *  saved libraryId, and onProgress hears each thing it does (REQ-AUTHOR-06).
 *  Nothing is written and nothing runs (ADR 0024). Aborting stops the model
 *  call, and its spend. */
export async function draftWorkflow(
  baseUrl: string,
  body: AuthorRequest,
  signal?: AbortSignal,
  onProgress?: (progress: AuthorProgress) => void,
): Promise<AuthorDraft> {
  const type = 'application/x-ndjson'
  const res = await request(baseUrl, 'POST', '/api/author', body, signal, type)
  // A server from before the stream answers once, at the end.
  if (!res.body || !res.headers.get('Content-Type')?.includes(type)) return res.json()
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read().catch((problem: unknown) => {
      // A connection lost on the way. Stopping it is another kind of error.
      if (problem instanceof TypeError) return { done: true, value: undefined } as const
      throw problem
    })
    if (done) throw new Error('The connection to the server closed before the draft was ready.')
    const lines = (rest + value).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      const { progress, result, error } = JSON.parse(line) as {
        progress?: AuthorProgress
        result?: AuthorDraft
        error?: string
      }
      if (error !== undefined) throw new Error(error)
      if (result) return result
      if (progress) onProgress?.(progress)
    }
  }
}

/** acceptDraft POSTs /api/author/accept: saves a reviewed draft as a library
 *  version. Edits saved since the draft was made are kept, and it is refused
 *  only when both changed the same part. */
export function acceptDraft(
  baseUrl: string,
  draft: AuthorDraft,
  libraryId?: string,
  request?: string,
): Promise<LibraryEntry> {
  return requestJSON(baseUrl, 'POST', '/api/author/accept', {
    draft: draft.draft,
    provenance: draft.provenance,
    request,
    summary: draft.reply,
    libraryId,
    expectedHash: libraryId ? draft.baseHash : undefined,
  })
}
