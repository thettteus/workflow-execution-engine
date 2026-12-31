import { Handle, type NodeProps, Position } from '@xyflow/react'
import { useState } from 'react'

import { assistantOnStep, useAssistant } from '../assistantStore'
import type { CanvasNode } from '../core/graph'
import type { ModelRef } from '../core/model'
import { duration } from '../core/chartData'
import { errorParts, tookMs, type NodeStatus } from '../core/live'
import { workflowLabel } from '../core/labels'
import { STEP_WIDTH } from '../core/layout'
import { PORT_Y } from '../core/route'
import { signal } from '../core/status'
import { openStepPicker } from '../core/stepPicker'
import { describeStep, stepLook } from '../core/steps'
import {
  groupModelFamilies,
  isSmallModel,
  modelOf,
  refOf,
  shortName,
  useProviderModels,
  useLocalModels,
  useWorkflowModel,
} from '../modelSelection'
import { persistStepModel } from '../workspacePersistence'
import { showReview } from '../review'
import { useInputValues } from '../runInputs'
import { useArtifact } from '../stepArtifact'
import { useWorkspace } from '../store'
import { useLive } from '../liveStore'
import { useAskingSteps } from '../toolAccess'
import { usePointedStep, useWatchedRun } from '../watchedRun'
import { useWorker } from '../workerModels'
import { Breakable } from './Breakable'
import { Icon } from './Icon'
import { NodeArtifactPreview } from './NodeArtifactPreview'
import { StepRecovery } from './Recovery'
import { PlusIcon } from './StepEdge'
import { StepIcon } from './StepIcon'
import { StepMenu } from './StepMenu'
import { StepWriting } from './StepWriting'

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
  const ai = kind === 'ai'
  const server = useLive((s) => s.serverUrl)
  const libraryId = useWorkspace(
    (s) => s.documents.find((d) => d.id === s.activeDocumentId)?.libraryId,
  )
  const assistant = useAssistant((s) => assistantOnStep(s, server, libraryId, node))
  const action = describeStep(node, useInputValues())
  const asks = useAskingSteps().includes(id)
  const last = useWorkspace((s) => !s.edges.some((e) => e.source === id))

  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  // Not the tab: it is new with each frame of a step's words.
  const requested = useLive((s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.requestedModel)
  const isWatching = useWatchedRun()
  const pointed = usePointedStep((s) => s.id === id)
  const status: NodeStatus =
    (isWatching ? live.nodes[id]?.status : undefined) ?? 'pending'
  const statusSignal = signal(status)
  const showStatus = isWatching && status !== 'pending'
  const notReached =
    isWatching &&
    !showStatus &&
    live.state !== 'running' &&
    live.state !== 'paused'
  const record = isWatching ? audit?.nodes[id] : undefined
  const liveNode = isWatching ? live.nodes[id] : undefined
  // A command that failed, or a site that refused, does not stop the run.
  const artifact = useArtifact(record, id)
  const answeredBadly = status !== 'failed' && artifact?.failed ? artifact.status : undefined
  const nodeStatusLabel =
    answeredBadly ??
    (status === 'succeeded'
      ? 'done'
      : liveNode?.rejected
        ? 'rejected'
        : statusSignal.label)
  const chip = answeredBadly ? signal('failed') : statusSignal
  const ms = status === 'cached' ? undefined : liveNode && tookMs(liveNode)
  const cost = liveNode?.costUsd ?? record?.costUsd ?? 0
  const tokens = liveNode?.tokens ?? record?.tokens ?? 0
  const error = liveNode?.error
  const wrong = error ? errorParts(error) : undefined
  const worker = useWorker(ai ? node.worker : undefined)
  const declared = worker && worker.model
  const purpose = worker?.description || worker?.objective
  const preference = useWorkflowModel()
  // The model that the step names, when no choice for the next run replaces it.
  const named = declared && modelOf(refOf(declared))
  const own = preference && !preference.keepStepModels ? null : named
  const running = isWatching && live.state === 'running' ? requested : undefined
  const actual = running?.keepStepModels && named ? named : running
  const effective = actual ?? own ?? preference
  const target = ai ? purpose : (action.needs ?? action.target)
  // A small card says what went wrong where it said what the step is for.
  const problem = data.compact ? wrong?.what : undefined
  const smallModel = ai && Boolean(effective?.model && isSmallModel(effective.model))
  const preview = (
    <NodeArtifactPreview
      stepId={id}
      record={record}
      ai={ai}
      ms={ms}
      compact={data.compact}
    />
  )

  return (
    <div
      // relative + a positive z-index keeps this card's own interactive
      // content (the artifact preview's expand button, M1.14b) above React
      // Flow's edge SVG layer — an edge's invisible, wider click-hit stroke
      // can otherwise sit on top of a card its bezier path passes close to.
      className={`step-card relative z-10 text-sm ${
        !selected && showStatus && status !== 'succeeded' && status !== 'cached'
          ? statusSignal.borderClass
          : ''
      }`}
      data-status={isWatching ? status : undefined}
      data-step={kind}
      data-selected={selected}
      data-pointed={isWatching && pointed}
      data-reached={!notReached}
      data-assistant={assistant}
      style={{ width: STEP_WIDTH }}
    >
      {assistant && (
        <span className="step-card-assistant">
          <Icon name="ai" />
          {assistant === 'writing' ? 'AI is writing' : 'Changed by AI'}
        </span>
      )}
      <Handle
        type="target"
        position={Position.Left}
        style={{ top: PORT_Y }}
      />
      <div className="step-card-heading">
        <StepIcon name={icon} />
        <div className="min-w-0">
          <div className="step-card-title" title={workflowLabel(node.id)}>
            {workflowLabel(node.id)}
          </div>
          {ai ? (
            <div
              className="step-card-model"
              role="group"
              aria-label={`Model for step ${id}`}
            >
              <span className="sr-only">{label}</span>
              {!actual && own && node.worker ? (
                <StepModelPicker stepId={id} workerRef={node.worker} model={own} />
              ) : effective?.model ? (
                <div
                  className="step-card-model-name"
                  title={`${actual ? 'Model in this run' : 'Model for the next run'}: ${effective.provider} · ${effective.model}`}
                >
                  {shortName(effective.model)}
                </div>
              ) : (
                <span className="token-muted">
                  {declared === undefined ? 'Resolving model…' : 'Model chosen in Run'}
                </span>
              )}
              {(actual || (preference && !own)) && (
                <span className="step-card-scope">
                  {actual ? 'this run' : 'next run'}
                </span>
              )}
              {smallModel && !isWatching && (
                <span
                  className="step-card-size"
                  title="Small model. Use shorter inputs with it."
                >
                  small<span className="sr-only"> model</span>
                </span>
              )}
            </div>
          ) : (
            <div className="step-card-kind">{action.action}</div>
          )}
        </div>
        <StepMenu stepId={id} />
      </div>
      {asks && (
        <span
          className="step-card-asks"
          title="The run stops here and shows you the change before it makes it."
        >
          <Icon name="lock" />
          Asks first
        </span>
      )}
      <p
        className="step-card-target"
        title={problem ?? target}
        data-problem={!!problem}
        data-needs={!ai && !!action.needs}
        data-exact={!ai && !action.needs && action.exact}
      >
        {(problem ?? target) && <Breakable text={(problem ?? target)!} />}
      </p>
      {isWatching && (
        <div
          className="step-card-run"
          role="group"
          aria-label={`Execution of step ${id}`}
        >
          <span className={`${chip.badgeClass} step-card-chip`}>
            <span aria-hidden="true">{chip.icon}</span>
            {showStatus ? nodeStatusLabel : notReached ? 'not run' : 'pending'}
          </span>
          {!!liveNode?.escalations && (
            <span
              className={`${signal('escalated').badgeClass} step-card-chip step-card-fallback`}
              title={`The first model's answer did not have the format this step asks for, so ${liveNode.model || 'the next model'} ${status === 'succeeded' ? 'answered' : 'tries'} instead.`}
            >
              <span aria-hidden="true">{signal('escalated').icon}</span>
              <span>{liveNode.model || 'next model'}</span>
            </span>
          )}
          {data.compact && wrong ? (
            <StepRecovery stepId={id} small />
          ) : data.compact && ai && status === 'running' ? (
            <StepWriting stepId={id} card="small" />
          ) : (
            showStatus && (
              <span
                className="step-card-usage"
                title={ai && tokens > 0 ? `${tokens.toLocaleString('en-US')} tokens` : undefined}
              >
                {[
                  ai && cost + tokens > 0 && `$${cost.toFixed(4)}`,
                  // A small card has the output button here.
                  !data.compact && status !== 'paused' && ms !== undefined && duration(ms),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            )
          )}
          {status === 'paused' && (
            <button
              type="button"
              className="nodrag step-card-review"
              onClick={(e) => {
                e.stopPropagation()
                showReview()
              }}
            >
              Review
            </button>
          )}
          {data.compact && preview}
        </div>
      )}
      {!data.compact &&
        (wrong ? (
          <>
            <p className="step-card-error" title={error}>
              {wrong.what}
              {wrong.fix && <span>To fix it, {wrong.fix}.</span>}
            </p>
            <StepRecovery stepId={id} small />
          </>
        ) : ai && status === 'running' ? (
          <StepWriting stepId={id} card="full" />
        ) : (
          preview
        ))}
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
  model: ModelRef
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
      {error && <p className="step-card-model-note">{error}</p>}
    </>
  )
}
