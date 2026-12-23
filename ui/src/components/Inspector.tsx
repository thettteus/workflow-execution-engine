import type { ReactNode } from 'react'
import { useState } from 'react'

import { workflowLabel } from '../core/labels'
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
import { stepLook } from '../core/steps'
import {
  nodeKind,
  type Budget,
  type ContextPolicy,
  type InputDecl,
  type Node as WFNode,
} from '../core/model'
import { useLive } from '../liveStore'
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
import { CrossIcon, Field as FormField } from './fields'
import { StepIcon } from './StepIcon'
import { Term } from './Term'
import { ToolForm } from './ToolForm'
import { WorkerEditor } from './WorkerEditor'

// Inspector is the right pane: the selected node's full picture — Goal,
// Contract, validation result, resolved context, artifact, cost/tokens/
// duration, and its own event history (REQ-UI-03) — or the workflow's own
// metadata and Budget form when nothing is selected. Everything here is a
// panel, never a modal (M1.13's one hard rule).
export function Inspector({
  width = 320,
  onAskAI,
  actions,
}: {
  width?: number | string
  onAskAI?: () => void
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
  const look = selected && stepLook(selected)
  const otherNodeIds = nodes.map((n) => n.id).filter((id) => id !== selectedId)

  return (
    <aside
      className="flex h-full shrink-0 flex-col border-l border-neutral-200 bg-white"
      style={{ width }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 text-sm font-medium text-neutral-900">
        <span className="step-title" title={selected?.id}>
          {look && <StepIcon name={look.icon} />}
          <span className="min-w-0">
            <span className="block truncate">{selected ? workflowLabel(selected.id) : 'Workflow'}</span>
            {look && <small>{look.label}</small>}
          </span>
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
            node={selected}
            live={live}
            audit={audit}
            dir={dirOf(fileName)}
            serverUrl={serverUrl}
            otherNodeIds={otherNodeIds}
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

  return (
    <div className="space-y-3">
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
      <div className="text-[11px] text-neutral-400">{label}</div>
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
  otherNodeIds,
  onAskAI,
  onNodeChange,
}: {
  node: WFNode
  documentId: string | null
  live: LiveState
  audit: Audit | null
  dir: string
  serverUrl: string
  otherNodeIds: string[]
  onAskAI?: () => void
  onNodeChange: (next: WFNode) => void
}) {
  const kind = nodeKind(node)
  const liveNode = live.nodes[node.id]
  const record = audit?.nodes[node.id]
  const [workerDefaultPolicy, setWorkerDefaultPolicy] = useState<
    ContextPolicy | undefined
  >(undefined)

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
  const toolVersion =
    kind === 'tool' && audit ? resolvedToolVersion(audit, node.id) : undefined

  const details = (
    <>
      {kind === 'worker' && (
        <Group title="What this step can read">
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
        </Group>
      )}
      <NodeDefinitionEditor
        node={node}
        kind={kind}
        onNodeChange={onNodeChange}
      />
      {contextHashes.length > 0 && (
        <Group title="What it read in this run">
          <ul className="space-y-0.5 font-mono text-xs text-neutral-700">
            {contextHashes.map((h) => {
              const fromNode = audit ? nodeIdForHash(audit, h) : undefined
              return <li key={h}>{fromNode ?? `${h.slice(0, 12)}…`}</li>
            })}
          </ul>
        </Group>
      )}
      {nodeEvents.length > 0 && (
        <Group title="Events">
          <EventList events={nodeEvents} fixedNodeId={node.id} />
        </Group>
      )}
    </>
  )

  return (
    <div className="space-y-4">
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
              <span className="token-muted">
                No model used
                {toolVersion &&
                  ` · ${node.tool?.toolName} ${toolVersion}`}
              </span>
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

      {kind === 'worker' && (
        <NodeExecutionIdentity
          node={node}
          audit={audit}
          answeredBy={liveNode?.model}
          escalations={liveNode?.escalations ?? 0}
        />
      )}

      <div className="step-form">
        <StepName
          key={node.id}
          node={node}
          taken={otherNodeIds}
          onNodeChange={onNodeChange}
        />
        {kind === 'tool' && <ToolForm node={node} onChange={onNodeChange} />}
        {kind === 'worker' && onAskAI && documentId && (
          <button
            type="button"
            className="btn draft-entry w-full"
            onClick={onAskAI}
          >
            Improve instructions and criteria with AI
          </button>
        )}
      </div>

      {kind === 'worker' && node.worker ? (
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
        >
          {details}
        </WorkerEditor>
      ) : (
        <Collapsible title="More settings">
          <div className="step-form">{details}</div>
        </Collapsible>
      )}
    </div>
  )
}

// What answered in the run on screen, and a model chosen for every AI step:
// both can differ from the model in this step's own settings.
function NodeExecutionIdentity({
  node,
  audit,
  answeredBy,
  escalations,
}: {
  node: WFNode
  audit: Audit | null
  answeredBy?: string
  escalations: number
}) {
  const override = useWorkflowModel()
  const server = useLive((s) => s.serverUrl)
  const path = useWorkspace((s) => s.fileName)
  const choose = useModelPreferences((s) => s.choose)
  const frozen = audit ? resolvedModelIdentity(audit, node.id) : undefined
  return (
    <>
      {frozen && (
        <section
          className="inspector-model-group"
          aria-label="Model in selected run"
        >
          <div className="inspector-subheading">Model in selected run</div>
          {frozen.worker.description && (
            <p className="token-muted">{frozen.worker.description}</p>
          )}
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
        </section>
      )}
      {override && (
        <section
          className="inspector-model-group"
          aria-label="Model for next run"
        >
          <p>
            The next run uses <code>{override.model}</code> for every AI step,
            instead of the model below.
          </p>
          {path && (
            <button
              className="btn"
              type="button"
              onClick={() => choose(modelPreferenceKey(server, path), null)}
            >
              Use per-step models
            </button>
          )}
        </section>
      )}
    </>
  )
}

function StepName({
  node,
  taken,
  onNodeChange,
}: {
  node: WFNode
  taken: string[]
  onNodeChange: (next: WFNode) => void
}) {
  const [name, setName] = useState(node.id)
  const next = name.trim()
  const problem =
    next === ''
      ? 'A step needs a name.'
      : taken.includes(next)
        ? 'Another step has this name.'
        : null
  return (
    <FormField
      label="Name"
      hint={problem && <span className="text-red-600">{problem}</span>}
    >
      {(id, hintId) => (
        <input
          id={id}
          type="text"
          value={name}
          aria-invalid={problem !== null}
          aria-describedby={hintId}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={() => {
            if (!problem && next !== node.id) onNodeChange({ ...node, id: next })
          }}
        />
      )}
    </FormField>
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
        Add input
      </button>
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="field">
      <h4 className="field-label">{title}</h4>
      {children}
    </section>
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
