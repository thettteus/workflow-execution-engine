import type { ReactNode } from 'react'
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { inputLabel, workflowLabel } from '../core/labels'
import type { Audit } from '../core/audit'
import {
  contextHashesFor,
  inputsRead,
  nodeIdForHash,
  resolvedModelIdentity,
  resolvedToolVersion,
} from '../core/audit'
import type { WorkflowMeta } from '../core/graph'
import { emptyLive, tookMs, type LiveState } from '../core/live'
import { searchOf } from '../core/searchRecord'
import { signal } from '../core/status'
import { stepId, stepLook, whatItReads } from '../core/steps'
import {
  nodeKind,
  type Budget,
  type ContextPolicy,
  type InputDecl,
  type Node as WFNode,
} from '../core/model'
import { useLive } from '../liveStore'
import { useInputValues } from '../runInputs'
import { useNeeds } from '../setupStatus'
import { useWorkspace } from '../store'
import {
  modelPreferenceKey,
  useModelPreferences,
  useWorkflowModel,
} from '../modelSelection'
import { persistRunSetup, persistStepVersion } from '../workspacePersistence'
import { dirOf, unsavedKeyOf, useWorker } from '../workerModels'
import { ArtifactViewer } from './ArtifactViewer'
import { Breakable } from './Breakable'
import { StepRecovery } from './Recovery'
import { StepMenu } from './StepMenu'
import { StepWriting } from './StepWriting'
import { ContextPolicyEditor } from './ContextPolicyEditor'
import { EventList } from './EventList'
import { CrossIcon, Field as FormField, Part } from './fields'
import { RunMark } from './RunMark'
import { SearchDetails } from './SearchDetails'
import { StepIcon } from './StepIcon'
import { ToolForm } from './ToolForm'
import { WorkerEditor } from './WorkerEditor'
import { WorkflowNeeds } from './WorkflowNeeds'
import { Icon } from './Icon'

// Inspector is the right pane: the selected step's settings and, apart from
// them, what it did in the run on screen (REQ-UI-03) — or the workflow's own
// metadata and Budget form when nothing is selected. Everything here is a
// panel, never a modal (M1.13's one hard rule).
export function Inspector({
  width = 320,
  step,
  onAskAI,
  actions,
}: {
  width?: number | string
  /** The step on screen, null for the workflow. Unset follows the canvas. */
  step?: string | null
  onAskAI?: (step: string) => void
  actions?: ReactNode
}) {
  const documentId = useWorkspace((s) => s.activeDocumentId)
  const libraryId = useWorkspace(
    (s) => s.documents.find((doc) => doc.id === documentId)?.libraryId,
  )
  const chosen = useWorkspace((s) => s.selectedNodeId)
  const selectedId = step === undefined ? chosen : step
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
  const look = selected && stepLook(selected)
  const otherNodeIds = nodes.map((n) => n.id).filter((id) => id !== selectedId)
  // Kept from step to step: whoever reads results reads the next one too.
  const [showResult, setShowResult] = useState(false)

  return (
    <aside
      className="flex h-full shrink-0 flex-col border-l border-neutral-200 bg-white"
      style={{ width }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 text-sm font-medium text-neutral-900">
        <span className="step-title">
          {look && <StepIcon name={look.icon} />}
          <span className="min-w-0">
            {selected ? (
              <StepName
                key={selected.id}
                node={selected}
                taken={otherNodeIds}
                onNodeChange={(next) => updateNodeBody(selected.id, next)}
              />
            ) : (
              'Workflow'
            )}
            {look && <small>{look.label}</small>}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {selected && <StepMenu stepId={selected.id} />}
          {actions}
        </span>
      </div>
      <div className="inspector-body">
        {selected ? (
          <NodeInspector
            key={`${documentId}:${selected.id}`}
            documentId={libraryId ? documentId : null}
            node={selected}
            live={live}
            audit={audit}
            dir={dirOf(fileName)}
            serverUrl={serverUrl}
            unsavedKey={unsavedKeyOf(
              serverUrl,
              { fileName, activeDocumentId: documentId },
              selected,
            )}
            showResult={showResult}
            onShowResult={setShowResult}
            onAskAI={onAskAI}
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

  const needs = useNeeds(useWorkflowModel(), useInputValues())

  return (
    <div className="space-y-3">
      {needs.length > 0 && (
        <Section title="What it uses">
          <WorkflowNeeds needs={needs} />
        </Section>
      )}
      <Section title="Limits of a run">
        <Limits
          budget={meta.budget}
          onChange={(budget) => onMetaChange({ ...meta, budget })}
        />
      </Section>

      <Section title="Asked before a run">
        <RunInputs
          inputs={meta.inputs ?? []}
          onChange={(inputs) =>
            onMetaChange({
              ...meta,
              inputs: inputs.length > 0 ? inputs : undefined,
            })
          }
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
                <dd className="min-w-0 break-all text-neutral-800">{value}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      <Collapsible title="Workflow source">
        <div className="space-y-2 rounded-lg bg-[var(--fill)] p-3">
          <dl className="grid grid-cols-2 gap-2">
            <Field label="workflow" value={`${meta.id}@${meta.version}`} />
            <Field label="source" value={fileName ?? 'not imported'} />
            <Field label="steps" value={String(nodes.length)} />
            <Field label="service" value={serverUrl} />
          </dl>
          {nodes.length === 0 && (
            <p className="permission">
              Import a workflow or choose a template before running.
            </p>
          )}
        </div>
      </Collapsible>

      <Collapsible title="Steps" defaultOpen>
        {nodes.length > 0 ? (
          <ul className="space-y-1">
            {nodes.map((node) => (
              <li key={node.id}>
                <button
                  type="button"
                  className="step-row"
                  onClick={() => useWorkspace.getState().selectNode(node.id)}
                >
                  <StepIcon name={stepLook(node).icon} />
                  <strong title={node.id}>{workflowLabel(node.id)}</strong>
                  <small>{stepLook(node).label}</small>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-neutral-400">No steps yet.</p>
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
      <div className="text-xs text-neutral-400">{label}</div>
      <div className={tone}>{value}</div>
    </div>
  )
}

function NodeInspector({
  node,
  documentId,
  live,
  audit,
  dir,
  serverUrl,
  unsavedKey,
  showResult,
  onShowResult,
  onAskAI,
  onNodeChange,
}: {
  node: WFNode
  documentId: string | null
  live: LiveState
  audit: Audit | null
  dir: string
  serverUrl: string
  unsavedKey: string
  showResult: boolean
  onShowResult: (show: boolean) => void
  onAskAI?: (step: string) => void
  onNodeChange: (next: WFNode) => void
}) {
  const kind = nodeKind(node)
  const liveNode = live.nodes[node.id]
  const record = audit?.nodes[node.id]
  const [workerDefaultPolicy, setWorkerDefaultPolicy] = useState<
    ContextPolicy | undefined
  >(undefined)
  const before = useWorkspace(
    useShallow((s) =>
      s.edges.filter((e) => e.target === node.id).map((e) => e.source),
    ),
  )

  const inputs = useWorkspace(
    useShallow((s) => (s.meta.inputs ?? []).map(({ name }) => name)),
  )

  // Prefer the audit's recorded events (available as soon as the snapshot is
  // fetched, incl. for a run started before this page loaded); fall back to
  // the live stream's own event buffer so a just-connected watch still shows
  // something before the first audit fetch resolves.
  const nodeEvents = (audit?.events ?? live.events).filter(
    (e) => e.nodeId === node.id,
  )
  const status = liveNode?.status ?? record?.state
  const hasResult = status !== undefined || nodeEvents.length > 0
  const onResult = hasResult && showResult

  const uses = useNeeds(useWorkflowModel(), useInputValues()).filter(
    ({ kind, state, steps, optional }) =>
      state &&
      ['model', 'key', 'connection'].includes(kind) &&
      [...steps, ...optional].includes(node.id),
  )

  const definition = (
    <NodeDefinitionEditor node={node} kind={kind} onNodeChange={onNodeChange} />
  )

  return (
    <>
      {hasResult && (
        <div
          className="segmented"
          role="group"
          aria-label="Step view"
          data-arrows="x"
        >
          <button
            type="button"
            aria-pressed={!onResult}
            onClick={() => onShowResult(false)}
          >
            Setup
          </button>
          <button
            type="button"
            aria-pressed={onResult}
            onClick={() => onShowResult(true)}
          >
            Result
          </button>
        </div>
      )}

      {hasResult && (
        <div className="step-form" hidden={!onResult}>
          <StepResult
            node={node}
            status={status}
            live={liveNode}
            audit={audit}
            events={nodeEvents}
          />
        </div>
      )}

      {/* It stays mounted, so looking at a result never costs what was typed. */}
      <div className="step-form" hidden={onResult}>
        {status === 'failed' && (
          <button
            type="button"
            className="row-link step-failed"
            onClick={() => onShowResult(true)}
          >
            <RunMark state="failed" />
            <span className="row-text">
              <strong>This step failed in the run</strong>
              {liveNode?.error && <small>{liveNode.error}</small>}
            </span>
          </button>
        )}
        {status === 'failed' && <StepRecovery stepId={node.id} />}
        {kind === 'worker' && <ModelOverride workerRef={node.worker} />}
        {kind === 'worker' && node.worker ? (
          <WorkerEditor
            workerRef={node.worker}
            dir={dir}
            serverUrl={serverUrl}
            unsavedKey={unsavedKey}
            onAskAI={documentId && onAskAI ? () => onAskAI(node.id) : undefined}
            onWorkerRefChange={(newRef) =>
              onNodeChange({ ...node, worker: newRef })
            }
            persistVersion={
              documentId
                ? (previous, save) =>
                    persistStepVersion(
                      serverUrl,
                      documentId,
                      node.id,
                      previous,
                      save,
                    )
                : undefined
            }
            onWorkerLoaded={(w) => setWorkerDefaultPolicy(w.contextPolicy)}
            reads={
              <Part
                label="Reads"
                value={whatItReads(
                  node.contextPolicy ?? workerDefaultPolicy,
                  before,
                )}
              >
                <ContextPolicyEditor
                  policy={node.contextPolicy}
                  workerDefault={workerDefaultPolicy}
                  before={before}
                  inputs={inputs}
                  onChange={(policy) => {
                    const next = { ...node }
                    if (policy) next.contextPolicy = policy
                    else delete next.contextPolicy
                    onNodeChange(next)
                  }}
                />
              </Part>
            }
          >
            {definition}
          </WorkerEditor>
        ) : (
          <ToolForm node={node} onChange={onNodeChange}>
            <Part label="Advanced">{definition}</Part>
          </ToolForm>
        )}
        {uses.length > 0 && (
          <section className="field">
            <h3 className="field-label">Key it uses</h3>
            <WorkflowNeeds needs={uses} />
          </section>
        )}
      </div>
    </>
  )
}

/** StepResult is what the step did in the run on screen. */
function StepResult({
  node,
  status,
  live,
  audit,
  events,
}: {
  node: WFNode
  status: string | undefined
  live: LiveState['nodes'][string] | undefined
  audit: Audit | null
  events: LiveState['events']
}) {
  const isAI = nodeKind(node) === 'worker'
  const record = audit?.nodes[node.id]
  const frozen = audit ? resolvedModelIdentity(audit, node.id) : undefined
  const toolVersion =
    !isAI && audit ? resolvedToolVersion(audit, node.id) : undefined
  // What no step wrote is an input of the run, in the order the step names them.
  const asked = audit ? [...inputsRead(audit, node.id)] : []
  const read = (audit ? contextHashesFor(audit, node.id) : []).map((hash) => {
    const from = audit ? nodeIdForHash(audit, hash) : undefined
    if (from) return workflowLabel(from)
    const input = asked.shift()
    return input ? inputLabel(input) : `${hash.slice(0, 12)}…`
  })
  const refused = events.filter((e) => e.type === 'ContractViolation').length
  const searched = searchOf(events, node.id)
  const called = events.findLast((e) => e.type === 'ToolCalled')?.payload?.input
  const address = (called as { url?: unknown } | undefined)?.url
  // Static once the step ends: a ticking clock belongs to the Timeline.
  const ms = live && tookMs(live)
  const took = ms === undefined ? undefined : `${(ms / 1000).toFixed(1)}s`
  const answeredBy = live?.model
  const measures = isAI
    ? [
        took,
        `$${(live?.costUsd ?? record?.costUsd ?? 0).toFixed(4)}`,
        `${(live?.tokens ?? record?.tokens ?? 0).toLocaleString('en-US')} tokens`,
      ]
    : [
        took,
        toolVersion && `${node.tool?.toolName} ${toolVersion}`,
        searched?.models?.length ? 'With models of this computer' : 'No model used',
      ]

  return (
    <>
      <div className="step-outcome">
        <RunMark state={status === 'cached' ? 'succeeded' : (status ?? '')} />
        <span className="row-text">
          <strong>
            {live?.rejected ? 'Rejected' : (outcomes[status ?? ''] ?? 'Not finished')}
          </strong>
          <small>{measures.filter(Boolean).join(' · ')}</small>
        </span>
      </div>
      {live?.status === 'failed' && live.error && (
        <>
          <pre className="step-error">{live.error}</pre>
          <StepRecovery stepId={node.id} />
        </>
      )}
      {isAI && <StepWriting stepId={node.id} />}
      {refused > 0 && (
        <p className="field-hint">
          {refused === 1 ? 'One answer' : `${refused} answers`} did not have the
          right fields, so wee asked again.
        </p>
      )}
      {typeof address === 'string' && (
        <section className="field">
          <h3 className="field-label">URL</h3>
          <p className="setup-value">
            <Breakable text={address} />
          </p>
        </section>
      )}
      {status !== 'failed' && (record || status === 'succeeded' || status === 'cached') && (
        <section className="field">
          <h3 className="field-label">Output</h3>
          <ArtifactViewer record={record} name={node.id} step={node.id} />
        </section>
      )}
      {searched && <SearchDetails search={searched} />}
      <div className="rows">
        {frozen && (
          <Part label="Model used" value={answeredBy ?? frozen.model}>
            {frozen.worker.description && (
              <p className="field-hint">{frozen.worker.description}</p>
            )}
            <dl className="inspector-data">
              <Field label="Model" value={frozen.model} />
              <Field label="Provider" value={frozen.provider} />
              {answeredBy && answeredBy !== frozen.model && (
                <Field
                  label="Answered by"
                  value={
                    live?.escalations
                      ? `${answeredBy}, after ${frozen.model} gave the wrong format`
                      : answeredBy
                  }
                />
              )}
              {frozen.connection && (
                <Field
                  label="Connection"
                  value={`${frozen.connection.label || frozen.connection.id} · ${frozen.connection.type}`}
                />
              )}
              <Field
                label="Step version"
                value={`${frozen.worker.id}@${frozen.worker.version}`}
              />
              {!!frozen.worker.model.cascade?.length && (
                <Field
                  label="Fallback models"
                  value={frozen.worker.model.cascade
                    .map((tier) => tier.model)
                    .join(' → ')}
                />
              )}
            </dl>
          </Part>
        )}
        {read.length > 0 && (
          <Part label="What it read" value={read.join(', ')}>
            <ul className="field-hint">
              {read.map((name, i) => (
                <li key={i}>{name}</li>
              ))}
            </ul>
          </Part>
        )}
        {events.length > 0 && (
          <Part label="Events" value={events.length}>
            <EventList events={events} />
          </Part>
        )}
      </div>
    </>
  )
}

const outcomes: Record<string, string> = {
  succeeded: 'Succeeded',
  cached: 'Reused an earlier result',
  failed: 'Failed',
  running: 'Running now',
  paused: 'Waiting for your review',
  pending: 'Not started yet',
  cancelled: 'Cancelled',
}

// A model chosen for every AI step of the next run wins over the one below.
function ModelOverride({ workerRef }: { workerRef: string | undefined }) {
  const override = useWorkflowModel()
  const own = useWorker(workerRef)?.model.model
  const server = useLive((s) => s.serverUrl)
  const path = useWorkspace((s) => s.fileName)
  const doc = useWorkspace((s) =>
    s.documents.find((d) => d.id === s.activeDocumentId),
  )
  const choose = useModelPreferences((s) => s.choose)
  if (!override || !own || override.keepStepModels) return null
  return (
    <section className="permission" aria-label="Model for next run">
      <p>
        The next run uses <code>{override.model}</code> for every AI step,
        instead of the model below.
      </p>
      {path && (
        <button
          className="btn"
          type="button"
          onClick={() => {
            const keep = { ...override, keepStepModels: true }
            if (doc?.libraryId)
              void persistRunSetup(server, doc.id, doc.libraryId, { model: keep })
            else choose(modelPreferenceKey(server, path), keep)
          }}
        >
          Keep the models that steps name
        </button>
      )}
    </section>
  )
}

/** StepName is the step's title, edited where it stands. */
function StepName({
  node,
  taken,
  onNodeChange,
}: {
  node: WFNode
  taken: string[]
  onNodeChange: (next: WFNode) => void
}) {
  const [name, setName] = useState(() => workflowLabel(node.id))
  const id = name === workflowLabel(node.id) ? node.id : stepId(name)
  const problem = !id
    ? 'A step needs a name.'
    : taken.includes(id)
      ? 'Another step has this name.'
      : null
  return (
    <>
      <label className="step-name" title={`Rename. ID: ${node.id}`}>
        <input
          type="text"
          aria-label="Name"
          value={name}
          size={Math.max(name.length, 4)}
          aria-invalid={problem !== null}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={() => {
            if (!problem && id !== node.id) onNodeChange({ ...node, id })
          }}
        />
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m3 10-.5 3.5L6 13l7-7-3-3-7 7Zm5.5-5.5 3 3" />
        </svg>
      </label>
      {problem && (
        <small className="step-name-problem" role="alert">
          {problem}
        </small>
      )}
    </>
  )
}

// NodeDefinitionEditor edits the step as the workflow file stores it, for what
// the form above does not cover.
function NodeDefinitionEditor({
  node,
  kind,
  onNodeChange,
}: {
  node: WFNode
  kind: 'worker' | 'tool' | 'invalid'
  onNodeChange: (next: WFNode) => void
}) {
  const [jsonError, setJsonError] = useState<string | null>(null)
  const toolName = node.tool?.toolName ?? 'terminal'
  const json = JSON.stringify(node.tool?.input ?? {}, null, 2)

  function changeKind(nextKind: string) {
    const base: WFNode = { id: node.id }
    if (node.contextPolicy) base.contextPolicy = node.contextPolicy
    if (node.onFailure) base.onFailure = node.onFailure
    onNodeChange(
      nextKind === 'worker'
        ? { ...base, worker: node.worker ?? `${node.id}@1.0.0` }
        : { ...base, tool: node.tool ?? { toolName: 'terminal', input: {} } },
    )
  }

  function saveJson(text: string) {
    let input: unknown
    try {
      input = JSON.parse(text)
    } catch {
      setJsonError('This is not valid JSON.')
      return
    }
    if (!input || Array.isArray(input) || typeof input !== 'object') {
      setJsonError('Write a JSON object, such as { "command": "ls" }.')
      return
    }
    setJsonError(null)
    onNodeChange({
      ...node,
      tool: { toolName, input: input as Record<string, unknown> },
    })
  }

  return (
    <>
      <FormField label="Step type">
        {(id) => (
          <select
            id={id}
            value={kind === 'tool' ? 'tool' : 'worker'}
            onChange={(e) => changeKind(e.target.value)}
          >
            <option value="worker">AI step</option>
            <option value="tool">Tool step</option>
          </select>
        )}
      </FormField>
      {kind === 'worker' && (
        <FormField label="Definition in use">
          {(id) => (
            <input
              id={id}
              type="text"
              className="font-mono"
              value={node.worker ?? ''}
              onChange={(e) => onNodeChange({ ...node, worker: e.target.value })}
            />
          )}
        </FormField>
      )}
      {kind === 'tool' && (
        <>
          <FormField label="Tool">
            {(id) => (
              <input
                id={id}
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
              />
            )}
          </FormField>
          <FormField
            label="Settings as JSON"
            hint={jsonError && <span className="text-red-600">{jsonError}</span>}
          >
            {(id, hintId) => (
              // Starts over when the form above changes the same settings.
              <textarea
                key={json}
                id={id}
                aria-describedby={hintId}
                className="font-mono"
                rows={6}
                defaultValue={json}
                onBlur={(e) => saveJson(e.target.value)}
              />
            )}
          </FormField>
        </>
      )}
    </>
  )
}

const limits: { key: keyof Budget; label: string; step?: number; unit?: number }[] = [
  { key: 'maxCostUsd', label: 'Model spend ($)', step: 0.01 },
  { key: 'maxTokens', label: 'Tokens', step: 1000 },
  { key: 'maxDurationMs', label: 'Time (minutes)', step: 1, unit: 60_000 },
  { key: 'maxRetriesPerNode', label: 'Retries per step' },
]

function Limits({
  budget,
  onChange,
}: {
  budget: Budget
  onChange: (budget: Budget) => void
}) {
  return (
    <div className="step-form">
      <div className="limits">
        {limits.map(({ key, label, step = 1, unit = 1 }) => (
          <FormField key={key} label={label}>
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                step={step}
                value={Number(((budget[key] ?? 0) / unit).toFixed(4))}
                onChange={(e) =>
                  onChange({
                    ...budget,
                    [key]:
                      key === 'maxCostUsd'
                        ? Number(e.target.value)
                        : Math.round(Number(e.target.value) * unit),
                  })
                }
              />
            )}
          </FormField>
        ))}
      </div>
      <p className="field-hint">
        A run stops when it reaches a limit. For spend, tokens and time, 0 means
        no limit.
      </p>
    </div>
  )
}

function RunInputs({
  inputs,
  onChange,
}: {
  inputs: InputDecl[]
  onChange: (inputs: InputDecl[]) => void
}) {
  const change = (at: number, input: InputDecl) =>
    onChange(inputs.map((old, i) => (i === at ? input : old)))
  return (
    <div className="answer-fields">
      {inputs.length === 0 && (
        <p className="field-hint">
          A value that changes from run to run, such as a URL. Any step can use
          it.
        </p>
      )}
      {inputs.map((input, at) => (
        <div key={at} className="answer-field">
          <input
            type="text"
            aria-label={`Name of input ${at + 1}`}
            value={input.name}
            onChange={(e) => change(at, { ...input, name: e.target.value })}
          />
          <input
            type="text"
            aria-label={`Default of ${input.name}`}
            placeholder={input.required ? 'Required' : 'Default'}
            value={input.default ?? ''}
            onChange={(e) =>
              change(at, { ...input, default: e.target.value || undefined })
            }
          />
          <button
            type="button"
            className="icon-button"
            aria-label={`Remove ${input.name}`}
            onClick={() => onChange(inputs.filter((_, i) => i !== at))}
          >
            <CrossIcon />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn"
        onClick={() => {
          let name = 'input'
          for (let i = 2; inputs.some((old) => old.name === name); i++)
            name = `input${i}`
          onChange([...inputs, { name, required: true }])
        }}
      >
        <Icon name="plus" />
        Add input
      </button>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="inspector-section">
      <h3>{title}</h3>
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
  children: ReactNode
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
