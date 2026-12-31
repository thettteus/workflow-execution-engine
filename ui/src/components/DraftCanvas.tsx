import {
  Background,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type EdgeTypes,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react'
import { useEffect, useMemo } from 'react'

import {
  changedSteps,
  conversationOf,
  edit,
  useAssistant,
  type Turn,
} from '../assistantStore'
import { wholeWorkflow, OVERVIEW_MIN_ZOOM } from '../core/canvas'
import { draftGraph, type Mark } from '../core/draftGraph'
import type { CanvasNode } from '../core/graph'
import { workflowLabel } from '../core/labels'
import { COMPACT_HEIGHT, STEP_WIDTH } from '../core/layout'
import type { Worker } from '../core/model'
import { PORT_Y, routeEdges } from '../core/route'
import { describeStep, stepLook } from '../core/steps'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { StepEdge } from './StepEdge'
import { StepIcon } from './StepIcon'

type DraftNode = CanvasNode & {
  data: { mark?: Mark; worker?: Worker; aimed?: boolean }
}

const nodeTypes: NodeTypes = { draft: DraftCard }
const edgeTypes: EdgeTypes = { step: StepEdge }
const words: Record<Mark, string> = { new: 'New', changed: 'Changed', gone: 'Removed' }

const count = (marks: Record<string, Mark>, mark: Mark) =>
  Object.values(marks).filter((m) => m === mark).length

function useGraph({ result }: Turn) {
  const nodes = useWorkspace((s) => s.nodes)
  return useMemo(
    () =>
      draftGraph(
        result!.base?.workflow,
        result!.draft!.workflow,
        changedSteps(result!),
        Object.fromEntries(nodes.map((n) => [n.id, n.position])),
      ),
    [result, nodes],
  )
}

/** Over the canvas while a draft waits: what it does to the workflow, and the way
 *  between it and the saved version. */
export function DraftBar({ turn, shown }: { turn: Turn; shown: boolean }) {
  const { marks, edges } = useGraph(turn)
  const said = [
    ...(['new', 'changed', 'gone'] as const).flatMap((mark) => {
      const n = count(marks, mark)
      return n > 0 ? [`${n} ${words[mark].toLowerCase()}`] : []
    }),
    edges.some((e) => e.data.mark) && 'connections changed',
  ].filter(Boolean)
  const choose = (aside?: string) => useAssistant.setState({ aside })
  return (
    <div className="draft-bar" role="group" aria-label="Draft on the canvas">
      <span role="status">
        <strong>{turn.result?.base ? 'AI draft' : 'Draft of a new workflow'}</strong>
        <small>{['not saved', ...said].join(' · ')}</small>
      </span>
      {turn.result?.base && (
        <div className="segmented" role="group" aria-label="What the canvas shows" data-arrows="x">
          <button type="button" aria-pressed={shown} onClick={() => choose()}>
            Draft
          </button>
          <button type="button" aria-pressed={!shown} onClick={() => choose(turn.id)}>
            Saved
          </button>
        </div>
      )}
    </div>
  )
}

/** The draft as it would be, to look at. Choosing a step makes the next request
 *  about it. */
export function DraftCanvas({ turn, libraryId }: { turn: Turn; libraryId?: string }) {
  const server = useLive((s) => s.serverUrl)
  const aimed = useAssistant((s) => conversationOf(s, server, libraryId)?.step)
  const graph = useGraph(turn)
  const workers = turn.result!.draft!.workers
  // A step added or deleted by hand changes the saved version: that is what shows.
  useEffect(
    () =>
      useWorkspace.subscribe((now, before) => {
        if (
          now.activeDocumentId === before.activeDocumentId &&
          now.nodes.length !== before.nodes.length
        )
          useAssistant.setState({ aside: turn.id })
      }),
    [turn.id],
  )
  const nodes = graph.nodes.map((n): DraftNode => ({
    ...n,
    type: 'draft',
    data: {
      ...n.data,
      mark: graph.marks[n.id],
      worker: workers.find((w) => `${w.id}@${w.version}` === n.data.node.worker),
      aimed: aimed === n.id,
    },
  }))
  const routes = useMemo(
    () =>
      routeEdges(
        new Map(
          graph.nodes.map((n) => [
            n.id,
            { ...n.position, width: STEP_WIDTH, height: COMPACT_HEIGHT },
          ]),
        ),
        graph.edges,
      ),
    [graph],
  )
  const edges = graph.edges.map((e) => ({
    ...e,
    type: 'step',
    data: { ...e.data, route: routes.get(e.id) },
    ariaLabel: `${e.source} to ${e.target}${e.data.mark ? `, ${words[e.data.mark].toLowerCase()}` : ''}`,
    markerEnd: {
      type: MarkerType.ArrowClosed,
      markerUnits: 'userSpaceOnUse',
      width: 22,
      height: 22,
      color: e.data.mark === 'new' ? 'var(--color-ai)' : 'var(--color-wire)',
    },
  }))

  return (
    <ReactFlow
      // Another draft is framed again.
      key={turn.id}
      className="wee-flow draft-flow"
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      nodesDraggable={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      deleteKeyCode={null}
      minZoom={OVERVIEW_MIN_ZOOM}
      fitView
      fitViewOptions={wholeWorkflow(window.innerHeight)}
      proOptions={{ hideAttribution: true }}
      onNodeClick={(_, { id }) => {
        if (graph.marks[id] === 'gone') return
        edit(server, libraryId, () => ({ step: id }))
        window.document
          .querySelector(`#turn-${turn.id} [data-part="${CSS.escape(id)}"]`)
          ?.scrollIntoView({ block: 'nearest' })
      }}
    >
      <Background color="transparent" gap={18} />
    </ReactFlow>
  )
}

function DraftCard({ data: { node, mark, worker, aimed } }: NodeProps<DraftNode>) {
  const { kind, icon } = stepLook(node)
  const { action, target } = describeStep(node)
  const about = kind === 'ai' ? worker?.description || worker?.objective : target
  return (
    <div
      className="step-card relative text-sm"
      data-step={kind}
      data-mark={mark}
      data-selected={aimed}
      style={{ width: STEP_WIDTH }}
    >
      {mark && <span className="step-card-mark">{words[mark]}</span>}
      <Handle type="target" position={Position.Left} style={{ top: PORT_Y }} />
      <div className="step-card-heading">
        <StepIcon name={icon} />
        <div className="min-w-0">
          <div className="step-card-title" title={workflowLabel(node.id)}>
            {workflowLabel(node.id)}
          </div>
          <div className="step-card-kind">{kind === 'ai' ? (worker?.model.model ?? 'Model chosen in Run') : action}</div>
        </div>
      </div>
      <p className="step-card-target" title={about}>
        {about}
      </p>
      <Handle type="source" position={Position.Right} style={{ top: PORT_Y }} />
    </div>
  )
}
