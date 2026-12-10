import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'

import type { Audit } from '../core/audit'
import {
  contextHashesFor,
  nodeIdForHash,
  resolvedModelIdentity,
  resolvedToolVersion,
} from '../core/audit'
import type { WorkflowMeta } from '../core/graph'
import { emptyLive, type LiveState } from '../core/live'
import { signal } from '../core/status'
import {
  nodeKind,
  type ContextPolicy,
  type Node as WFNode,
  type Worker,
} from '../core/model'
import { fetchLibraryWorkflow } from '../liveClient'
import { useLive } from '../liveStore'
import { budget as budgetSchema } from '../schemas'
import { useWorkspace } from '../store'
import {
  modelPreferenceKey,
  useModelPreferences,
  useWorkflowModel,
} from '../modelSelection'
import { persistStepVersion } from '../workspacePersistence'
import { dirOf } from '../workerModels'
import { ArtifactViewer } from './ArtifactViewer'
import { StepMenu } from './StepMenu'
import { ContextPolicyEditor } from './ContextPolicyEditor'
import { EventList } from './EventList'
import { SchemaForm } from './SchemaForm'
import { Term } from './Term'
import { WorkerEditor } from './WorkerEditor'

// Inspector is the right pane: the selected node's full picture — Goal,
// Contract, validation result, resolved context, artifact, cost/tokens/
// duration, and its own event history (REQ-UI-03) — or the workflow's own
// metadata and Budget form when nothing is selected. Everything here is a
// panel, never a modal (M1.13's one hard rule).
export function Inspector({
  width = 320,
  actions,
}: {
  width?: number | string
  actions?: ReactNode
}) {
  const documentId = useWorkspace((s) => s.activeDocumentId)
  const libraryId = useWorkspace(
    (s) => s.documents.find((doc) => doc.id === documentId)?.libraryId,
  )
  const selectedId = useWorkspace((s) => s.selectedNodeId)
  const nodes = useWorkspace((s) => s.nodes)
  const fileName = useWorkspace((s) => s.fileName)
  const updateNodeBody = useWorkspace((s) => s.updateNodeBody)
  const meta = useWorkspace((s) => s.meta)
  const setMeta = useWorkspace((s) => s.setMeta)
  const watchedRun = useLive((s) => s.live)
  const runPath = useLive(
    (s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.workflowRef,
  )
  const activeAudit = useLive((s) => s.audit)
  const differentRun = runPath
    ? runPath !== fileName
    : Boolean(watchedRun.workflow && watchedRun.workflow !== meta.id)
  const audit = differentRun ? null : activeAudit
  const live = differentRun ? emptyLive() : watchedRun
  const serverUrl = useLive((s) => s.serverUrl)

  const selected = nodes.find((n) => n.id === selectedId)?.data.node
  const otherNodeIds = nodes.map((n) => n.id).filter((id) => id !== selectedId)

  return (
    <aside
      className="flex h-full shrink-0 flex-col border-l border-neutral-200 bg-white"
      style={{ width }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 text-sm font-medium text-neutral-900">
        <span className="truncate" title={selected?.id}>
          {selected?.id ?? 'Workflow'}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {selected && <StepMenu stepId={selected.id} />}
          {actions}
        </span>
      </div>
      <div className="flex-1 overflow-auto p-3 text-sm">
        {selected ? (
          <NodeInspector
            key={`${documentId}:${selected.id}`}
            documentId={libraryId ? documentId : null}
            libraryId={libraryId}
            node={selected}
            live={live}
            audit={audit}
            dir={dirOf(fileName)}
            serverUrl={serverUrl}
            otherNodeIds={otherNodeIds}
            onNodeChange={(next) => updateNodeBody(selected.id, next)}
          />
        ) : (
          <WorkflowInspector
            meta={meta}
            fileName={fileName}
            nodes={nodes.map((n) => n.data.node)}
            live={live}
            audit={audit}
            serverUrl={serverUrl}
            onMetaChange={setMeta}
          />
        )}
      </div>
    </aside>
  )
}

function WorkflowInspector({
  meta,
  fileName,
  nodes,
  live,
  audit,
  serverUrl,
  onMetaChange,
}: {
  meta: WorkflowMeta
  fileName: string | null
  nodes: WFNode[]
  live: LiveState
  audit: Audit | null
  serverUrl: string
  onMetaChange: (meta: WorkflowMeta) => void
}) {
  const completed = Object.values(live.nodes).filter(
    (n) => n.status === 'succeeded' || n.status === 'cached',
  ).length
  const failed = Object.values(live.nodes).filter(
    (n) => n.status === 'failed',
  ).length
  const cached = Object.values(live.nodes).filter(
    (n) => n.status === 'cached',
  ).length

  return (
    <div className="space-y-3">
      <Section title="Workflow budget">
        <p className="mb-2 text-xs token-muted">
          Cost and token limits apply to model calls across the workflow.
          Duration limits the full execution, including tool steps.
        </p>
        <SchemaForm
          schema={budgetSchema}
          formData={meta.budget}
          onChange={(b) => onMetaChange({ ...meta, budget: b })}
        />
      </Section>

      <Section title="Selected run">
        {live.state === 'idle' && !audit ? (
          <p className="text-xs text-neutral-400">
            Run status, cost, cache, and failures appear here after execution.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 font-mono text-xs">
            <WorkflowStat
              label="state"
              value={live.state === 'idle' ? 'idle' : `${live.state} run`}
              tone={stateTone(live.state)}
            />
            <WorkflowStat
              label="progress"
              value={`${completed}/${nodes.length}`}
              tone={failed > 0 ? 'text-red-700' : 'text-neutral-900'}
            />
            <WorkflowStat label="cached" value={String(cached)} />
            <WorkflowStat
              label="failed"
              value={String(failed)}
              tone={failed > 0 ? 'text-red-700' : undefined}
            />
            <WorkflowStat
              label="cost"
              value={`$${live.totalCostUsd.toFixed(4)} total`}
            />
            <WorkflowStat label="tokens" value={String(live.totalTokens)} />
          </div>
        )}
      </Section>

      {audit?.inputs && Object.keys(audit.inputs).length > 0 && (
        <Section title="Inputs (this run)">
          <dl className="space-y-1">
            {Object.entries(audit.inputs).map(([name, value]) => (
              <div
                key={name}
                className="flex items-baseline gap-1.5 font-mono text-xs"
              >
                <dt className="text-neutral-500">{name}</dt>
                <dd className="truncate text-neutral-800" title={value}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      <Collapsible title="Workflow source">
        <div className="space-y-2 rounded border border-neutral-200 bg-neutral-50 p-2">
          <dl className="grid grid-cols-2 gap-2">
            <Field label="workflow" value={`${meta.id}@${meta.version}`} />
            <Field label="source" value={fileName ?? 'not imported'} />
            <Field label="nodes" value={String(nodes.length)} />
            <Field label="service" value={serverUrl} />
          </dl>
          {nodes.length === 0 && (
            <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-800">
              Import a workflow or choose a template before running.
            </p>
          )}
          {meta.inputs && meta.inputs.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-semibold text-neutral-400">
                Run inputs
              </div>
              <div className="flex flex-wrap gap-1">
                {meta.inputs.map((input) => (
                  <span
                    key={input.name}
                    className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-neutral-600 ring-1 ring-neutral-200"
                  >
                    {input.name}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </Collapsible>

      <Collapsible title="Workflow steps">
        {nodes.length > 0 ? (
          <ul className="space-y-1">
            {nodes.map((node) => (
              <li
                key={node.id}
                className="flex items-center justify-between gap-2 rounded border border-neutral-100 px-2 py-1 text-xs"
              >
                <span className="truncate font-mono text-neutral-800">
                  {node.id}
                </span>
                <span className="shrink-0 text-neutral-500">
                  {nodeKind(node) === 'worker'
                    ? 'AI step'
                    : nodeKind(node) === 'tool'
                      ? 'Tool step'
                      : 'Invalid'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-neutral-400">No nodes yet.</p>
        )}
      </Collapsible>
    </div>
  )
}

function stateTone(state: LiveState['state']) {
  return signal(state).textClass
}

function WorkflowStat({
  label,
  value,
  tone = 'text-neutral-900',
}: {
  label: string
  value: string
  tone?: string
}) {
  return (
    <div>
      <div className="text-[11px] text-neutral-400">{label}</div>
      <div className={tone}>{value}</div>
    </div>
  )
}

function NodeInspector({
  node,
  documentId,
  libraryId,
  live,
  audit,
  dir,
  serverUrl,
  otherNodeIds,
  onNodeChange,
}: {
  node: WFNode
  documentId: string | null
  libraryId?: string
  live: LiveState
  audit: Audit | null
  dir: string
  serverUrl: string
  otherNodeIds: string[]
  onNodeChange: (next: WFNode) => void
}) {
  const kind = nodeKind(node)
  const liveNode = live.nodes[node.id]
  const record = audit?.nodes[node.id]
  const [workerDefaultPolicy, setWorkerDefaultPolicy] = useState<
    ContextPolicy | undefined
  >(undefined)
  const [authoredWorker, setAuthoredWorker] = useState<Worker | undefined>()

  // Prefer the audit's recorded events (available as soon as the snapshot is
  // fetched, incl. for a run started before this page loaded); fall back to
  // the live stream's own event buffer so a just-connected watch still shows
  // something before the first audit fetch resolves.
  const nodeEvents = (audit?.events ?? live.events).filter(
    (e) => e.nodeId === node.id,
  )
  const violations = nodeEvents.filter(
    (e) => e.type === 'ContractViolation',
  ).length
  const status = liveNode?.status ?? record?.state
  const ran = status === 'succeeded' || status === 'cached'
  const contextHashes = audit ? contextHashesFor(audit, node.id) : []

  // Static once the node ends — a live-ticking clock belongs to the Timeline's
  // Gantt bars (which already own a `now` tick), not this summary; computing
  // Date.now() directly in render would make the component impure.
  const duration =
    liveNode?.startedAt != null && liveNode.endedAt != null
      ? `${((liveNode.endedAt - liveNode.startedAt) / 1000).toFixed(1)}s`
      : liveNode?.startedAt != null
        ? 'running…'
        : '—'

  return (
    <div className="space-y-3">
      <Section title="Model and execution">
        <NodeExecutionIdentity
          node={node}
          audit={audit}
          authoredWorker={authoredWorker}
          answeredBy={liveNode?.model}
          escalations={liveNode?.escalations ?? 0}
        />
      </Section>

      {(record || ran || liveNode?.error) && (
        <Section title="Output" term="Artifact">
          <ArtifactViewer record={record} />
        </Section>
      )}

      {(status !== undefined || nodeEvents.length > 0) && (
        <Section title="Run result">
          {liveNode?.status === 'failed' && liveNode.error ? (
            <p className="text-xs text-red-700">{liveNode.error}</p>
          ) : violations > 0 ? (
            <p className="text-xs text-amber-700">
              {violations} contract violation{violations === 1 ? '' : 's'},
              retried
            </p>
          ) : ran ? (
            <p className="text-xs text-emerald-700">
              valid — no contract violations
            </p>
          ) : (
            <p className="text-xs text-neutral-400">not run yet</p>
          )}
          <div
            className="inspector-measures"
            aria-label={
              kind === 'worker'
                ? 'Model usage and duration'
                : 'Execution timing'
            }
          >
            {kind === 'tool' && (
              <span className="token-muted">Execution timing</span>
            )}

            <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-neutral-700">
              {kind === 'worker' && (
                <>
                  <span>
                    ${(liveNode?.costUsd ?? record?.costUsd ?? 0).toFixed(4)}
                  </span>
                  <span>{liveNode?.tokens ?? record?.tokens ?? 0} tok</span>
                </>
              )}
              <span>Duration: {duration}</span>
              {!!liveNode?.retries && (
                <span className="text-amber-700">
                  {liveNode.retries} retr{liveNode.retries === 1 ? 'y' : 'ies'}
                </span>
              )}
            </div>
          </div>
        </Section>
      )}

      <Collapsible title="Resolved context">
        {contextHashes.length > 0 ? (
          <ul className="space-y-0.5 font-mono text-xs text-neutral-700">
            {contextHashes.map((h) => {
              const fromNode = audit ? nodeIdForHash(audit, h) : undefined
              return <li key={h}>{fromNode ?? `${h.slice(0, 12)}…`}</li>
            })}
          </ul>
        ) : (
          <p className="text-xs text-neutral-400">
            {ran ? 'none admitted' : 'not resolved yet'}
          </p>
        )}
      </Collapsible>

      {kind === 'worker' && node.worker && (
        <Collapsible title="AI step settings" defaultOpen>
          <WorkerEditor
            workerRef={node.worker}
            dir={dir}
            serverUrl={serverUrl}
            onWorkerRefChange={(newRef) =>
              onNodeChange({ ...node, worker: newRef })
            }
            persistVersion={
              documentId
                ? (previous, save) =>
                    persistStepVersion(serverUrl, documentId, node.id, previous, save)
                : undefined
            }
            onWorkerLoaded={(w) => {
              setWorkerDefaultPolicy(w.contextPolicy)
              setAuthoredWorker(w)
            }}
          />
        </Collapsible>
      )}

      {kind === 'worker' && (
        <Collapsible title="Context policy">
          <ContextPolicyEditor
            policy={node.contextPolicy}
            workerDefault={workerDefaultPolicy}
            availableNodeIds={otherNodeIds}
            onChange={(policy) => {
              const next = { ...node }
              if (policy) next.contextPolicy = policy
              else delete next.contextPolicy
              onNodeChange(next)
            }}
          />
        </Collapsible>
      )}

      {kind === 'tool' && (
        <Collapsible title="Raw tool input">
          <pre className="max-h-64 overflow-auto rounded bg-neutral-50 p-2 font-mono text-xs text-neutral-700">
            {JSON.stringify(node.tool?.input ?? {}, null, 2)}
          </pre>
        </Collapsible>
      )}

      <Collapsible title="Step definition">
        <NodeDefinitionEditor
          node={node}
          kind={kind}
          otherNodeIds={otherNodeIds}
          onNodeChange={onNodeChange}
          serverUrl={serverUrl}
          libraryId={libraryId}
        />
      </Collapsible>

      <Collapsible title="Events">
        <EventList events={nodeEvents} fixedNodeId={node.id} />
      </Collapsible>
    </div>
  )
}

function NodeExecutionIdentity({
  node,
  audit,
  authoredWorker,
  answeredBy,
  escalations = 0,
}: {
  node: WFNode
  audit: Audit | null
  authoredWorker?: Worker
  answeredBy?: string
  escalations?: number
}) {
  const configuredModel = useWorkflowModel()
  const server = useLive((s) => s.serverUrl)
  const path = useWorkspace((s) => s.fileName)
  const choose = useModelPreferences((s) => s.choose)
  const kind = nodeKind(node)
  if (kind === 'tool') {
    const version = audit ? resolvedToolVersion(audit, node.id) : undefined
    return (
      <div className="inspector-model-group">
        <span className={signal('deterministic').badgeClass}>
          <span aria-hidden="true">{signal('deterministic').icon}</span>
          {signal('deterministic').label}
        </span>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
          <Field label="model" value="no model" />
          <Field label="tool" value={node.tool?.toolName ?? 'unknown'} />
          <Field label="version" value={version ?? 'not resolved yet'} />
          <Field
            label="source"
            value={version ? 'frozen execution event' : 'authored definition'}
          />
        </dl>
      </div>
    )
  }

  if (kind === 'worker') {
    const frozen = audit ? resolvedModelIdentity(audit, node.id) : undefined
    const worker = frozen?.worker ?? authoredWorker
    const nextModel = configuredModel ?? authoredWorker?.model
    const showNextModel =
      !frozen ||
      configuredModel ||
      (nextModel &&
        (nextModel.provider !== frozen.provider ||
          nextModel.model !== frozen.model))
    const description = worker?.description

    return (
      <div className="inspector-model-groups">
        {frozen && (
          <section
            className="inspector-model-group"
            aria-label="Model in selected run"
          >
            <div className="inspector-subheading">Model in selected run</div>
            <dl className="inspector-data">
              <Field label="model id" value={frozen.model} />
              <Field label="provider" value={frozen.provider} />
              {answeredBy && answeredBy !== frozen.model && (
                <Field
                  label="answered by"
                  value={
                    escalations > 0
                      ? `${answeredBy} · ${escalations} escalations`
                      : answeredBy
                  }
                />
              )}
              {frozen.connection && (
                <Field
                  label="connection"
                  value={`${frozen.connection.label || frozen.connection.id} · ${frozen.connection.type}`}
                />
              )}
              <Field label="source" value="frozen execution snapshot" />
            </dl>
            <Collapsible title="Recorded step details">
              <dl className="inspector-data">
                <Field
                  label="step version"
                  value={`${frozen.worker.id}@${frozen.worker.version}`}
                />
                {!!frozen.worker.model.cascade?.length && (
                  <Field
                    label="fallback models"
                    value={frozen.worker.model.cascade
                      .map((tier) => tier.model)
                      .join(' → ')}
                  />
                )}
              </dl>
            </Collapsible>
          </section>
        )}
        {showNextModel && (
          <section
            className="inspector-model-group"
            aria-label="Model for next run"
          >
            <div className="inspector-subheading">Model for next run</div>
            <dl className="inspector-data">
              <Field
                label="model"
                value={nextModel?.model || 'Choose a model in AI step settings'}
              />
              {nextModel?.provider && (
                <Field label="provider" value={nextModel.provider} />
              )}
            </dl>
            {configuredModel && path && (
              <div className="inspector-model-override">
                <p className="token-muted">
                  This choice applies to every AI step.
                </p>
                <button
                  className="btn"
                  type="button"
                  onClick={() => choose(modelPreferenceKey(server, path), null)}
                >
                  Use per-step models
                </button>
              </div>
            )}
          </section>
        )}
        {description && <p className="token-muted">{description}</p>}
      </div>
    )
  }

  return <p className="text-xs text-red-700">Invalid node definition.</p>
}

function NodeDefinitionEditor({
  node,
  kind,
  otherNodeIds,
  onNodeChange,
  serverUrl,
  libraryId,
}: {
  node: WFNode
  kind: 'worker' | 'tool' | 'invalid'
  otherNodeIds: string[]
  onNodeChange: (next: WFNode) => void
  serverUrl: string
  libraryId?: string
}) {
  const [nodeId, setNodeId] = useState(node.id)
  const [toolInputText, setToolInputText] = useState(
    JSON.stringify(node.tool?.input ?? {}, null, 2),
  )
  const [toolInputError, setToolInputError] = useState<string | null>(null)
  const trimmedId = nodeId.trim()
  const idError =
    trimmedId.length === 0
      ? 'Node id is required.'
      : otherNodeIds.includes(trimmedId)
        ? 'Node id must be unique.'
        : null

  function commitNodeId() {
    if (idError || trimmedId === node.id) return
    onNodeChange({ ...node, id: trimmedId })
  }

  function changeKind(nextKind: 'worker' | 'tool') {
    const base: WFNode = { id: node.id }
    if (node.contextPolicy) base.contextPolicy = node.contextPolicy
    if (node.onFailure) base.onFailure = node.onFailure
    if (nextKind === 'worker') {
      onNodeChange({
        ...base,
        worker: node.worker ?? `${node.id}@1.0.0`,
      })
      return
    }
    onNodeChange({
      ...base,
      tool: node.tool ?? { toolName: 'terminal', input: {} },
    })
  }

  function commitToolInput() {
    if (kind !== 'tool') return
    try {
      const parsed = JSON.parse(toolInputText) as Record<string, unknown>
      if (
        parsed == null ||
        Array.isArray(parsed) ||
        typeof parsed !== 'object'
      ) {
        setToolInputError('Tool input must be a JSON object.')
        return
      }
      setToolInputError(null)
      onNodeChange({
        ...node,
        tool: { toolName: node.tool?.toolName ?? 'terminal', input: parsed },
      })
    } catch {
      setToolInputError('Tool input is not valid JSON.')
    }
  }

  return (
    <div className="space-y-2 rounded border border-neutral-200 bg-neutral-50 p-2">
      <label className="block">
        <span className="text-[11px] text-neutral-500">
          Node id
        </span>
        <input
          type="text"
          value={nodeId}
          onChange={(e) => setNodeId(e.target.value)}
          onBlur={commitNodeId}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            }
          }}
          className="mt-0.5 w-full rounded border border-neutral-300 bg-white px-1.5 py-1 font-mono text-xs"
        />
        {idError && <p className="mt-0.5 text-xs text-red-600">{idError}</p>}
      </label>

      <label className="block">
        <span className="text-[11px] text-neutral-500">
          Node type
        </span>
        <select
          value={kind === 'tool' ? 'tool' : 'worker'}
          onChange={(e) => changeKind(e.target.value as 'worker' | 'tool')}
          className="mt-0.5 w-full rounded border border-neutral-300 bg-white px-1.5 py-1 text-xs"
        >
          <option value="worker">AI step</option>
          <option value="tool">Tool step</option>
        </select>
      </label>

      {kind === 'worker' && (
        <label className="block">
          <span className="text-[11px] text-neutral-500">
            Worker ref
          </span>
          <input
            type="text"
            value={node.worker ?? ''}
            onChange={(e) => onNodeChange({ ...node, worker: e.target.value })}
            className="mt-0.5 w-full rounded border border-neutral-300 bg-white px-1.5 py-1 font-mono text-xs"
          />
        </label>
      )}

      {kind === 'tool' && (
        <>
          <label className="block">
            <span className="text-[11px] text-neutral-500">
              Tool name
            </span>
            <input
              type="text"
              value={node.tool?.toolName ?? ''}
              onChange={(e) =>
                onNodeChange({
                  ...node,
                  tool: {
                    toolName: e.target.value,
                    input: node.tool?.input ?? {},
                  },
                })
              }
              className="mt-0.5 w-full rounded border border-neutral-300 bg-white px-1.5 py-1 font-mono text-xs"
            />
          </label>
          {node.tool?.toolName === 'filesystem' ? (
            <FilesystemFields
              input={node.tool.input ?? {}}
              serverUrl={serverUrl}
              libraryId={libraryId}
              onChange={(input) =>
                onNodeChange({ ...node, tool: { toolName: 'filesystem', input } })
              }
            />
          ) : (
          <label className="block">
            <span className="text-[11px] text-neutral-500">
              Tool input JSON
            </span>
            <textarea
              value={toolInputText}
              onChange={(e) => setToolInputText(e.target.value)}
              onBlur={commitToolInput}
              rows={5}
              className="mt-0.5 w-full rounded border border-neutral-300 bg-white px-1.5 py-1 font-mono text-[11px]"
            />
            {toolInputError && (
              <p className="mt-0.5 text-xs text-red-600">{toolInputError}</p>
            )}
          </label>
          )}
        </>
      )}
    </div>
  )
}

const fieldClass =
  'mt-0.5 w-full rounded border border-neutral-300 bg-white px-1.5 py-1 text-xs'

// FilesystemFields edits a Files step as a form instead of raw JSON, and names
// the real folder a relative path resolves against.
function FilesystemFields({
  input,
  serverUrl,
  libraryId,
  onChange,
}: {
  input: Record<string, unknown>
  serverUrl: string
  libraryId?: string
  onChange: (input: Record<string, unknown>) => void
}) {
  const [root, setRoot] = useState<string>()
  useEffect(() => {
    if (!serverUrl || !libraryId) return
    let live = true
    fetchLibraryWorkflow(serverUrl, libraryId).then(
      (r) => live && setRoot(r.workspaceRoot),
      () => {},
    )
    return () => {
      live = false
    }
  }, [serverUrl, libraryId])
  const op = typeof input.op === 'string' ? input.op : 'list'
  const path = typeof input.path === 'string' ? input.path : ''
  const content = typeof input.content === 'string' ? input.content : ''
  const set = (key: string, value: string) => onChange({ ...input, [key]: value })

  return (
    <>
      <label className="block">
        <span className="text-[11px] text-neutral-500">Operation</span>
        <select value={op} onChange={(e) => set('op', e.target.value)} className={fieldClass}>
          <option value="list">List a folder</option>
          <option value="read">Read a file</option>
          <option value="write">Write a file</option>
        </select>
      </label>
      <label className="block">
        <span className="text-[11px] text-neutral-500">Path</span>
        <input
          type="text"
          value={path}
          placeholder="."
          onChange={(e) => set('path', e.target.value)}
          className={`${fieldClass} font-mono`}
          aria-describedby="filesystem-path-hint"
        />
      </label>
      <p id="filesystem-path-hint" className="text-[11px] text-neutral-500">
        Relative to the workspace folder
        {root ? (
          <>
            {' '}
            <code className="break-all">{root}</code>
          </>
        ) : null}
        . Use <code>.</code> for the folder itself, or a subfolder like <code>src</code>.
      </p>
      {op === 'write' && (
        <label className="block">
          <span className="text-[11px] text-neutral-500">Content</span>
          <textarea
            value={content}
            onChange={(e) => set('content', e.target.value)}
            rows={5}
            className={`${fieldClass} font-mono`}
          />
        </label>
      )}
    </>
  )
}

function Section({
  title,
  term,
  children,
}: {
  title: string
  /** When set, wraps the title in a first-encounter, dismissible explanation
   *  of the domain term it names (M1.14d) — omit for a section whose title
   *  isn't project jargon (e.g. "Cost · tokens · duration"). */
  term?: 'Contract' | 'Context policy' | 'Artifact'
  children: React.ReactNode
}) {
  return (
    <section className="inspector-section">
      <h3>{term ? <Term name={term}>{title}</Term> : title}</h3>
      {children}
    </section>
  )
}

function Collapsible({
  title,
  defaultOpen = false,
  children,
}: {
  title: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  return (
    <details className="inspector-disclosure" open={defaultOpen}>
      <summary>{title}</summary>
      <div className="mt-2">{children}</div>
    </details>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-neutral-500">{label}</dt>
      <dd className="truncate font-mono text-neutral-900" title={value}>
        {value}
      </dd>
    </div>
  )
}
