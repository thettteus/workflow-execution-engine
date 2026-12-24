import { Handle, type NodeProps, Position } from '@xyflow/react'
import { useState } from 'react'

import type { CanvasNode } from '../core/graph'
import type { ModelConfig } from '../core/model'
import type { NodeStatus } from '../core/live'
import { workflowLabel } from '../core/labels'
import { STEP_WIDTH } from '../core/layout'
import { PORT_Y } from '../core/route'
import { signal } from '../core/status'
import { openStepPicker } from '../core/stepPicker'
import { describeStep, stepLook } from '../core/steps'
import {
  groupModelFamilies,
  isSmallModel,
  useProviderModels,
  useLocalModels,
  useWorkflowModel,
} from '../modelSelection'
import { persistStepModel } from '../workspacePersistence'
import { useWorkspace } from '../store'
import { useLive } from '../liveStore'
import { useWatchedRun } from '../watchedRun'
import { useWorker } from '../workerModels'
import { NodeArtifactPreview } from './NodeArtifactPreview'
import { PlusIcon } from './StepEdge'
import { StepIcon } from './StepIcon'
import { StepMenu } from './StepMenu'

// WorkflowNode renders one graph node. An AI step is a round card in the other
// theme's colors with its model; a tool step is a squarer card that says what it
// does under an icon colored by tool, so the kinds differ in shape and tone. Handles on left/right let
// the user draw dependency edges. While a `wee serve` execution is being watched (liveStore), the node's border and a
// small status pill reflect that node's live state — a pure rendering overlay,
// never written back into the canonical graph (graph.ts stays untouched).
export function WorkflowNode({
  id,
  data,
  selected: marked,
}: NodeProps<CanvasNode>) {
  const node = data.node
  // A step added or opened from elsewhere is chosen before the canvas marks it.
  const chosen = useWorkspace((s) => s.selectedNodeId)
  const selected = chosen ? chosen === id : marked
  const { kind, icon, label } = stepLook(node)
  const action = describeStep(node)
  const last = useWorkspace((s) => !s.edges.some((e) => e.source === id))

  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const runTab = useLive((s) => s.tabs.find((tab) => tab.id === s.activeTabId))
  const isWatching = useWatchedRun()
  const status: NodeStatus =
    (isWatching ? live.nodes[id]?.status : undefined) ?? 'pending'
  const statusSignal = signal(status)
  const nodeStatusLabel = status === 'succeeded' ? 'done' : statusSignal.label
  const showStatus = isWatching && status !== 'pending'
  const notReached =
    isWatching &&
    !showStatus &&
    live.state !== 'running' &&
    live.state !== 'paused'
  const record = isWatching ? audit?.nodes[id] : undefined
  const liveNode = isWatching ? live.nodes[id] : undefined
  const cost = liveNode?.costUsd ?? record?.costUsd ?? 0
  const tokens = liveNode?.tokens ?? record?.tokens ?? 0
  const error = liveNode?.error
  const worker = useWorker(kind === 'ai' ? node.worker : undefined)
  const declared = worker && worker.model
  const purpose = worker?.description || worker?.objective
  const preference = useWorkflowModel()
  const actual =
    isWatching && live.state === 'running' ? runTab?.requestedModel : undefined
  const effective = actual ?? preference ?? declared
  const smallModel = Boolean(effective?.model && isSmallModel(effective.model))
  const preview = (
    <NodeArtifactPreview
      stepId={id}
      record={record}
      ai={kind === 'ai'}
      ms={
        liveNode?.startedAt !== undefined && liveNode.endedAt !== undefined
          ? liveNode.endedAt - liveNode.startedAt
          : undefined
      }
      compact={data.compact}
    />
  )

  return (
    <div
      // relative + a positive z-index keeps this card's own interactive
      // content (the artifact preview's expand button, M1.14b) above React
      // Flow's edge SVG layer — an edge's invisible, wider click-hit stroke
      // can otherwise sit on top of a card its bezier path passes close to.
      className={`step-card relative z-10 px-3 py-2.5 text-sm ${
        !selected && showStatus && status !== 'succeeded' && status !== 'cached'
          ? statusSignal.borderClass
          : ''
      }`}
      data-status={isWatching ? status : undefined}
      data-step={kind}
      data-selected={selected}
      data-reached={!notReached}
      style={{ width: STEP_WIDTH }}
    >
      <Handle
        type="target"
        position={Position.Left}
        style={{ top: PORT_Y }}
      />
      <div className="step-card-heading">
        <StepIcon name={icon} />
        <div className="min-w-0">
          <div
            className="truncate font-semibold text-neutral-900"
            title={node.id}
          >
            {workflowLabel(node.id)}
          </div>
          {kind === 'ai' ? (
            <div
              className="step-card-model"
              role="group"
              aria-label={`Model for step ${id}`}
            >
              <span className="sr-only">{label}</span>
              {!actual && !preference && declared?.model && node.worker ? (
                <StepModelPicker
                  stepId={id}
                  workerRef={node.worker}
                  model={declared}
                />
              ) : effective?.model ? (
                <div
                  className="step-card-model-name"
                  title={`${actual ? 'Model in this run' : 'Model for the next run'}: ${effective.provider} · ${effective.model}`}
                >
                  {effective.model}
                </div>
              ) : (
                <span className="token-muted">
                  {declared === undefined
                    ? 'Resolving model…'
                    : 'Choose a model in step settings'}
                </span>
              )}
              {(actual || preference) && (
                <span className="step-card-scope">
                  {actual ? 'this run' : 'next run'}
                </span>
              )}
            </div>
          ) : (
            <div className="step-card-kind">{label}</div>
          )}
        </div>
        <StepMenu stepId={id} />
      </div>
      {kind === 'tool' && (
        <p className="step-card-does" title={action.does} data-needs={!!action.needs}>
          {action.needs ?? action.does}
        </p>
      )}
      {kind === 'ai' && purpose && (
        <p className="step-card-purpose" title={purpose}>
          {purpose}
        </p>
      )}
      {smallModel && (
        <span
          className="step-card-size"
          title="Use shorter inputs with this model."
        >
          Small model
        </span>
      )}
      {isWatching && (
        <div
          className="step-card-run"
          role="group"
          aria-label={`Execution of step ${id}`}
        >
          <div className="step-card-run-line">
            <span className={statusSignal.badgeClass}>
              <span aria-hidden="true">{statusSignal.icon}</span>
              {showStatus ? nodeStatusLabel : notReached ? 'not run' : 'pending'}
            </span>
            {!!liveNode?.escalations && (
              <span
                className={signal('escalated').badgeClass}
                title={`Retried with ${liveNode.model ?? 'a fallback model'}`}
              >
                <span aria-hidden="true">{signal('escalated').icon}</span>
                {signal('escalated').label}
              </span>
            )}
            {data.compact && error ? (
              <span className="step-card-problem" title={error}>
                {error.replace(/^node "[^"]*": /, '')}
              </span>
            ) : (
              kind === 'ai' &&
              showStatus &&
              cost + tokens > 0 && (
                <span className="step-card-usage">
                  ${cost.toFixed(4)} · {tokens} tok
                </span>
              )
            )}
            {data.compact && preview}
          </div>
          {error && !data.compact && (
            <div className="step-card-error overflow-hidden" title={error}>
              {error}
            </div>
          )}
        </div>
      )}
      {!data.compact && preview}
      <Handle
        type="source"
        position={Position.Right}
        style={{ top: PORT_Y }}
      />
      {last && (
        <button
          type="button"
          className="nodrag nopan step-add"
          data-on="right"
          style={{ top: PORT_Y - 12 }}
          data-step-picker
          aria-label={`Add a step after ${id}`}
          onClick={(e) => {
            e.stopPropagation()
            openStepPicker({
              after: id,
              anchor: e.currentTarget.getBoundingClientRect(),
            })
          }}
        >
          <PlusIcon />
        </button>
      )}
    </div>
  )
}

const OTHER_MODEL = '\u0000other'

// StepModelPicker changes an AI step's model on the step itself, saved as a new
// step version exactly as the step settings save it (REQ-UI-37, REQ-UI-34).
// Other providers and typed ids stay in the step settings.
function StepModelPicker({
  stepId,
  workerRef,
  model,
}: {
  stepId: string
  workerRef: string
  model: ModelConfig
}) {
  const server = useLive((s) => s.serverUrl)
  const documentId = useWorkspace((s) => s.activeDocumentId)
  const local = useLocalModels(server, false)
  const listed = useProviderModels(server, model.provider)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const title = `Model: ${model.provider} · ${model.model}`
  if (!documentId)
    return (
      <div className="step-card-model-name" title={title}>
        {model.model}
      </div>
    )
  const models = Array.from(
    new Set([
      model.model,
      ...listed,
      ...(local.servers.find((s) => s.id === model.provider)?.models ?? []),
    ]),
  )
  return (
    <>
      <select
        className="nodrag step-card-model-select"
        aria-label={`Change model of step ${stepId}`}
        title={title}
        value={model.model}
        disabled={saving}
        onChange={(e) => {
          const picked = e.target.value
          if (picked === OTHER_MODEL) {
            useWorkspace.getState().selectNode(stepId)
            return
          }
          setSaving(true)
          setError(null)
          persistStepModel(server, documentId, stepId, workerRef, {
            provider: model.provider,
            model: picked,
          })
            .catch((err) =>
              setError(err instanceof Error ? err.message : String(err)),
            )
            .finally(() => setSaving(false))
        }}
      >
        {groupModelFamilies(models).map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </optgroup>
        ))}
        <option value={OTHER_MODEL}>Other provider or model…</option>
      </select>
      {saving && (
        <span className="step-card-model-note" role="status">
          Saving model…
        </span>
      )}
      {error && <p className="step-card-error">{error}</p>}
    </>
  )
}
