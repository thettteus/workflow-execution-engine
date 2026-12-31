// The audit response: GET /api/executions/{id} (core/server's Audit, wrapping
// core/replay.Timeline). This is what the live event stream (core/live.ts)
// cannot carry — the frozen Workflow and its Workers (so a node's Goal and
// Contract render, REQ-UI-03), plus each node's actual artifact bytes
// (REQ-UI-04) — not just the hash/type ArtifactCreated puts on the wire.
//
// Two views of the same execution coexist deliberately (PRIN-02): `live.ts`
// folds the event stream into evolving per-node status for the Gantt/canvas;
// this module is the frozen-at-start-plus-final-artifacts complement the
// Inspector reads its "what did this Worker see, and what did it produce"
// answer from. Neither is a copy of the other — the audit response IS the
// server's replay.Timeline, byte-identical.

import type { Budget, Worker, Workflow } from './model'
import type { WFEvent } from './live'
import type { RunModel } from '../liveClient'

export type NodeRecordState =
  'pending' | 'running' | 'succeeded' | 'failed' | 'skipped'

/** NodeRecord mirrors core/replay.NodeRecord. Content is base64 (encoding/json's
 *  default for a Go []byte field) — decode with contentText/contentBytes below. */
export interface NodeRecord {
  state: NodeRecordState
  hash?: string
  type?: string
  content?: string
  costUsd?: number
  tokens?: number
  error?: string
}

/** Template mirrors core/server.Template — one row of GET /api/templates
 *  (M1.14's gallery): a `wee export` bundle's identity, nothing more (no
 *  UI-only/proprietary template format — the bundle IS the template).
 *  tools/writeCapable/expectedCostUsd/expectedDurationMs/inputs (M2.3) mirror
 *  core/registry.TemplateFacts, embedded in the Go struct — derived from the
 *  workflow itself, never a hand-maintained manifest. */
export interface Template {
  name: string
  workflowId: string
  version: string
  nodeCount: number
  requiredConnections?: string[]
  tools: string[]
  writeCapable: boolean
  expectedCostUsd: number
  expectedDurationMs: number
  inputs: TemplateInput[]
  /** A recorded run of it can be played (REQ-UI-27). */
  recorded?: boolean
}

/** TemplateInput mirrors core/registry.TemplateInput — one declared workflow
 *  input, enough to guide a user before they import/run a template. */
export interface TemplateInput {
  name: string
  required: boolean
  description: string
  default: string
}

/** ImportedTemplate mirrors core/server.importTemplateResponse — POST
 *  /api/templates/{name}/import's response: where the unpacked files landed
 *  (for POST /api/run to resolve later) and the workflow itself. Template
 *  imports live under the server workspace state dir, not the repository root. */
export interface ImportedTemplate {
  libraryId?: string
  entry?: LibraryEntry
  workflowPath: string
  workflow: Workflow
}

/** ExecutionSummary mirrors core/server.ExecutionSummary — one row of GET
 *  /api/executions (M1.14's history table, REQ-METRIC-01/02). Cheap: no
 *  artifact bytes, just what the event log's ExecutionStarted/Finished and
 *  WorkerFinished events already carry. */
export interface ExecutionSummary {
  id: string
  workflow: string
  workflowPath?: string
  startedAt?: string
  version: string
  state: string
  spentCostUsd: number
  spentTokens: number
  durationMs: number
  /** Time in AI steps, in tools, and waiting for approval. */
  aiMs?: number
  toolMs?: number
  waitMs?: number
  /** Spend by step id, for the steps that cost anything. */
  stepCostUsd?: Record<string, number>
  /** Set on a failed run; the reason is a label shared by similar failures. */
  failedStep?: string
  failureReason?: string
  /** Set when a watch started the run (core/server.RunTrigger). */
  trigger?: RunTrigger
}

/** What a watch reacts to (REQ-ROUTE-12, REQ-ROUTE-16). */
export type WatchEvent = 'merge' | 'pull_request' | 'issue' | 'workflow_failure'

/** RunTrigger mirrors core/server.RunTrigger. */
export interface RunTrigger {
  watch: string
  event?: WatchEvent
  repo: string
  branch?: string
  commit?: string
  base?: string
  number?: number
  key?: string
  url?: string
}

/** LibraryEntry mirrors core/server.LibraryEntry (REQ-CTRL-08). */
export interface LibraryEntry {
  id: string
  name: string
  path: string
  workflowId: string
  version: string
  hash: string
  createdAt: string
  updatedAt: string
  runSetup?: LibraryRunSetup
  /** Every saved version, oldest first. Only one entry read by id has them. */
  versions?: LibraryVersion[]
  /** What its steps may do without asking (ADR 0027). */
  standing?: StandingApproval[]
}

/** StandingApproval mirrors core/server.LibraryStanding: an approval that also
 *  answers in later runs, and the run a person gave it in. */
export interface StandingApproval {
  key: string
  nodeId: string
  mutation?: Record<string, unknown>
  executionId: string
  approvedAt: string
}

export interface LibraryVersion {
  hash: string
  version: string
  savedAt: string
  /** Set for a draft of the assistant that a person saved. */
  ai?: { request?: string; summary?: string; model?: string; edited?: boolean }
  /** A person went back to an earlier version with this hash. */
  restored?: boolean
}

export interface LibraryRunSetup {
  model: RunModel | null
  inputs?: Record<string, string>
}

/** WatchRecord mirrors core/server.WatchRecord. */
export interface WatchRecord {
  at: string
  kind: 'baseline' | 'started' | 'exploration' | 'skipped' | 'failed'
  commit?: string
  base?: string
  executionId?: string
  reason?: string
  key?: string
  url?: string
}

/** BranchWatch mirrors core/server's watch view: config, ledger, interval. */
export interface BranchWatch {
  id: string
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
  paused?: boolean
  createdAt: string
  checkEverySeconds: number
  state: {
    head?: string
    dispatched?: string
    lastCheckedAt?: string
    lastError?: string
    records?: WatchRecord[]
  }
}

/** Settings mirrors core/settings.Settings — the durable, non-secret
 *  control-plane config (GET/PUT /api/settings, REQ-CTRL-05). It never carries a
 *  secret value: ProviderKeyEnv records the env-var NAME a provider's key comes
 *  from, never the key (PRIN-10). */
export interface Settings {
  providerBaseUrls?: Record<string, string>
  providerKeyEnv?: Record<string, string>
  defaultBudgetUsd?: number
  cacheMode?: string
  workspaceRoot?: string
  templatePaths?: string[]
  connections?: Connection[]
  notifications?: NotificationSettings
  /** Model providers the assistant may send what it opens in this project to. */
  assistantReads?: string[]
}

export interface NotificationSettings {
  enabled?: boolean
  browserEnabled?: boolean
  events?: Partial<Record<NotificationEventKey, boolean>>
  thresholds?: {
    minCostUsd?: number
    minDurationSec?: number
    onFailureOnly?: boolean
  }
  quietHours?: {
    enabled?: boolean
    start?: string
    end?: string
  }
}

export type NotificationEventKey =
  | 'finished'
  | 'failed'
  | 'cancelled'
  | 'budget-warning'
  | 'budget-exceeded'
  | 'contract-violation'
  | 'approval-needed'

export interface Connection {
  id: string
  label: string
  kind: 'model-provider' | 'change-source'
  type: string
  baseUrl?: string
  secretEnv?: string
  defaults?: Record<string, string>
}

/** Audit mirrors core/server.Audit (replay.Timeline plus the derived State). */
export interface Audit {
  executionId: string
  workflow: Workflow
  budget: Budget
  events: WFEvent[]
  nodes: Record<string, NodeRecord>
  spentCostUsd: number
  spentTokens: number
  definitionHashes?: Record<string, string>
  workers?: Record<string, Worker>
  /** The resolved value (supplied or default) behind each of the workflow's
   *  declared Inputs (REQ-INPUT-01) — what this run was actually run against. */
  inputs?: Record<string, string>
  connectionRefs?: Record<string, Connection>
  /** Set when the run tested one step alone (REQ-CTRL-10). */
  stepTest?: { step: string; source?: string }
  state: string
}

/** contentText decodes a NodeRecord's base64 content as UTF-8 text — every
 *  artifact type the Inspector renders as text (Diff, Markdown, JSON, Code,
 *  TestResult, Report) goes through this. Returns undefined if there's no
 *  content yet (node pending/skipped) or it fails to decode. */
export function contentText(rec: NodeRecord | undefined): string | undefined {
  if (!rec?.content) return undefined
  try {
    return decodeURIComponent(escape(atob(rec.content)))
  } catch {
    return undefined
  }
}

/** contentDataURL builds a downloadable data: URL for a NodeRecord's raw
 *  bytes — the File artifact viewer's download link, and usable for any other
 *  type too (an image, an arbitrary Report). mimeType defaults to a generic
 *  binary type since domain.Artifact.mimeType isn't recorded on the wire yet
 *  (see core/domain/artifact.go — never actually populated at runtime). */
export function contentDataURL(
  rec: NodeRecord | undefined,
  mimeType = 'application/octet-stream',
): string | undefined {
  if (!rec?.content) return undefined
  return `data:${mimeType};base64,${rec.content}`
}

/** contextHashesFor returns the artifact hashes a node's WorkerFinished event
 *  admitted as its resolved context (policy.Hashes, REQ-CTXPOL-03) — literally
 *  what the Worker saw, not a description of the policy. Empty if the node
 *  hasn't finished yet, was cached (no contextHashes recorded on that path —
 *  core/engine/node.go:236), or saw nothing (mode: none). */
export function contextHashesFor(audit: Audit, nodeId: string): string[] {
  const ev = audit.events.find(
    (e) => e.type === 'WorkerFinished' && e.nodeId === nodeId,
  )
  const hashes = ev?.payload?.contextHashes
  return Array.isArray(hashes)
    ? hashes.filter((h): h is string => typeof h === 'string')
    : []
}

/** nodeIdForHash finds which node in this execution produced a given artifact
 *  hash — how the Inspector resolves a context hash back to actual content:
 *  every hash a context policy can admit is some upstream node's own output,
 *  produced within the same execution and already in `audit.nodes`. */
export function nodeIdForHash(audit: Audit, hash: string): string | undefined {
  return Object.entries(audit.nodes).find(([, rec]) => rec.hash === hash)?.[0]
}

/** workerRef returns the "id@version" a node resolves to, or undefined for a
 *  tool-backed (or malformed) node — the key into Audit.workers. */
export function workerRef(audit: Audit, nodeId: string): string | undefined {
  return audit.workflow.nodes.find((n) => n.id === nodeId)?.worker
}

/** inputsRead names the inputs of the run an AI step was given (REQ-INPUT-06). */
export function inputsRead(audit: Audit, nodeId: string): string[] {
  const node = audit.workflow.nodes.find((n) => n.id === nodeId)
  const policy = node?.contextPolicy ?? audit.workers?.[node?.worker ?? '']?.contextPolicy
  return policy?.params?.inputs ?? []
}

export interface ModelIdentity {
  worker: Worker
  provider: string
  model: string
  connection?: Connection
}

/** resolvedModelIdentity reads only the frozen execution snapshot: the Worker
 * definition that actually ran plus the non-secret connection reference the
 * service resolved for its provider. It never consults current Settings or a
 * re-fetched Worker, so later authored edits cannot rewrite history
 * (REQ-UI-19). */
export function resolvedModelIdentity(
  audit: Audit,
  nodeId: string,
): ModelIdentity | undefined {
  const ref = workerRef(audit, nodeId)
  const worker = ref ? audit.workers?.[ref] : undefined
  if (!worker?.model.model) return undefined
  const provider = worker.model.provider || 'openai'
  return {
    worker,
    provider,
    model: worker.model.model,
    connection: audit.connectionRefs?.[provider],
  }
}

/** resolvedToolVersion returns the implementation version recorded at the
 * invocation/approval boundary. A not-yet-run deterministic node has no
 * resolved tool version in the frozen definition, so callers must say that
 * plainly rather than inventing one (REQ-UI-18). */
export function resolvedToolVersion(
  audit: Audit,
  nodeId: string,
): string | undefined {
  for (let i = audit.events.length - 1; i >= 0; i -= 1) {
    const event = audit.events[i]
    if (event.nodeId !== nodeId) continue
    if (
      event.type === 'ToolCalled' &&
      typeof event.payload?.version === 'string'
    ) {
      return event.payload.version
    }
    if (
      event.type === 'ApprovalRequested' &&
      typeof event.payload?.toolVersion === 'string'
    ) {
      return event.payload.toolVersion
    }
  }
  return undefined
}
