import { Handle, type NodeProps, Position } from '@xyflow/react'

import type { CanvasNode } from '../core/graph'
import { nodeKind } from '../core/model'
import type { NodeStatus } from '../core/live'
import { signal } from '../core/status'
import { useWorkflowModel, isSmallModel } from '../modelSelection'
import { useWorkspace } from '../store'
import { useLive } from '../liveStore'
import { useWorkerModel } from '../workerModels'
import { NodeArtifactPreview } from './NodeArtifactPreview'

// WorkflowNode renders one graph node. Worker and tool nodes read distinctly (a
// kind badge + the reference), so the graph's two node kinds are legible at a
// glance. Handles on left/right let the user draw dependency edges. While a
// `wee serve` execution is being watched (liveStore), the node's border and a
// small status pill reflect that node's live state — a pure rendering overlay,
// never written back into the canonical graph (graph.ts stays untouched).
export function WorkflowNode({
  id,
  data,
  selected,
  sourcePosition = Position.Right,
  targetPosition = Position.Left,
}: NodeProps<CanvasNode>) {
  const node = data.node
  const kind = nodeKind(node)
  const detail =
    kind === 'tool' ? (node.tool?.toolName ?? '—') : (node.worker ?? '—')
  const kindSignal = signal(
    kind === 'worker'
      ? 'model-backed'
      : kind === 'tool'
        ? 'deterministic'
        : 'invalid-kind',
  )

  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const path = useWorkspace((s) => s.fileName)
  const workspaceId = useWorkspace((s) => s.meta.id)
  const runTab = useLive((s) => s.tabs.find((tab) => tab.id === s.activeTabId))
  const isWatching = live.state !== 'idle' && (runTab?.workflowRef ? runTab.workflowRef === path : !live.workflow || live.workflow === workspaceId)
  const status: NodeStatus = (isWatching ? live.nodes[id]?.status : undefined) ?? 'pending'
  const statusSignal = signal(status)
  const nodeStatusLabel = status === 'succeeded' ? 'done' : statusSignal.label
  const showStatus = isWatching && status !== 'pending'
  const record = isWatching ? audit?.nodes[id] : undefined
  const liveNode = isWatching ? live.nodes[id] : undefined
  const cost = liveNode?.costUsd ?? record?.costUsd ?? 0
  const tokens = liveNode?.tokens ?? record?.tokens ?? 0
  const error = liveNode?.error
  const declared = useWorkerModel(kind === 'worker' ? node.worker : undefined)
  const preference = useWorkflowModel()
  const actual = isWatching && live.state === 'running' ? runTab?.requestedModel : undefined
  const effective = actual ?? preference ?? declared
  const noModel = !effective?.model && declared !== undefined

  return (
    <div
      // relative + a positive z-index keeps this card's own interactive
      // content (the artifact preview's expand button, M1.14b) above React
      // Flow's edge SVG layer — an edge's invisible, wider click-hit stroke
      // can otherwise sit on top of a card its bezier path passes close to.
      className={`relative z-10 w-64 rounded-md border bg-white px-3 py-2 text-sm shadow-sm ${
        selected
          ? 'border-neutral-900'
          : isWatching
            ? statusSignal.borderClass
            : 'border-neutral-300'
      } ${status === 'running' ? 'animate-pulse' : ''}`}
    >
      <Handle
        type="target"
        position={targetPosition}
        className="!bg-neutral-400"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium text-neutral-900" title={node.id}>
          {node.id}
        </span>
        <span className={kindSignal.badgeClass}>
          <span aria-hidden="true">{kindSignal.icon}</span>
          {kind === 'worker' ? 'AI step' : kindSignal.label}
        </span>
      </div>
      <div
        className="mt-0.5 truncate font-mono text-xs text-neutral-500"
        title={detail}
      >
        {detail}
      </div>
      {kind === 'worker' && effective?.model && (
        <div
          className="mt-0.5 truncate font-mono text-[11px] text-neutral-700"
          title={`${actual ? 'Running with' : 'Model'}: ${effective.provider} · ${effective.model}`}
        >
          {effective.model}
          {actual && <span className="workflow-node-model-tag">Running</span>}
        </div>
      )}
      {kind === 'worker' && effective?.model && isSmallModel(effective.model) && (
        <p className="workflow-node-model-advice">Best with short inputs</p>
      )}
      {kind === 'worker' && noModel && (
        <div className="mt-0.5 text-[11px] font-medium text-amber-700">
          Choose a model
        </div>
      )}
      <div className="mt-1.5 flex min-h-5 items-center gap-1.5">
        {showStatus ? (
          <span className={statusSignal.badgeClass}>
            <span aria-hidden="true">{statusSignal.icon}</span>
            {nodeStatusLabel}
          </span>
        ) : (
          <span className={signal('pending').badgeClass}>
            <span aria-hidden="true">{signal('pending').icon}</span>
            pending
          </span>
        )}
        {!!liveNode?.escalations && (
          <span
            className={signal('escalated').badgeClass}
            title={`cascade moved this node to ${liveNode.model ?? 'a costlier tier'}`}
          >
            <span aria-hidden="true">{signal('escalated').icon}</span>
            {signal('escalated').label}
          </span>
        )}
        {kind === 'worker' && (
          <span className="truncate font-mono text-[10px] text-neutral-500">
            ${cost.toFixed(4)} · {tokens} tok
          </span>
        )}
      </div>
      {error && (
        <div
          className={`mt-1 max-h-10 rounded border border-red-100 bg-red-50 px-1.5 py-1 text-[10px] leading-tight text-red-700 ${data.compact ? 'truncate' : 'overflow-hidden'}`}
        >
          <span title={error}>{error}</span>
        </div>
      )}
      <NodeArtifactPreview record={record} compact={data.compact} />
      <Handle
        type="source"
        position={sourcePosition}
        className="!bg-neutral-400"
      />
    </div>
  )
}
