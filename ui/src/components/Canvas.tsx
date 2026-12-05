import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'

import { READABLE_FIT_VIEW } from '../core/canvas'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { WorkflowNode } from './WorkflowNode'

const nodeTypes: NodeTypes = { workflow: WorkflowNode }

// Canvas is the center pane: the workflow graph as a React Flow diagram, wired
// straight to the store. Editing here (drag, connect) mutates the same graph
// export reads — there is no separate canvas model.
export function Canvas({
  onBrowseTemplates,
  onImportWorkflow,
  onStartTour,
  onNewWorkflow,
  onOpenHistory,
}: {
  onBrowseTemplates?: () => void
  onImportWorkflow?: () => void
  onStartTour?: () => void
  onNewWorkflow?: () => void
  onOpenHistory?: () => void
}) {
  const nodes = useWorkspace((s) => s.nodes)
  const hasDocument = useWorkspace((s) => s.activeDocumentId !== null)
  const edges = useWorkspace((s) => s.edges)
  const onNodesChange = useWorkspace((s) => s.onNodesChange)
  const onEdgesChange = useWorkspace((s) => s.onEdgesChange)
  const onConnect = useWorkspace((s) => s.onConnect)
  const selectNode = useWorkspace((s) => s.selectNode)
  const relayout = useWorkspace((s) => s.relayout)

  // Data actively flowing into a node currently running a live execution
  // (REQ-UI-02's "animated edge flow") — a pure rendering overlay, never
  // written back into the canonical edge (which carries no `animated` field).
  const liveNodes = useLive((s) => s.live.nodes)
  const isWatching = useLive((s) => s.live.state !== 'idle')

  if (nodes.length === 0) {
    return (
      <div className="canvas-grid welcome-canvas">
        <section className="welcome-layout" aria-labelledby="welcome-title">
          <div className="welcome-copy">
            <h1 id="welcome-title">
              {hasDocument ? 'Start this ' : 'Run your first '}
              <mark>workflow.</mark>
            </h1>
            <p>
              Start with a template for a task like reviewing a change,
              generating tests, or assessing risk. Follow each step and see what
              it produces.
            </p>
            <div className="welcome-actions">
              {onBrowseTemplates && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onBrowseTemplates}
                >
                  Browse templates <span aria-hidden="true">→</span>
                </button>
              )}
              {onImportWorkflow && (
                <button
                  type="button"
                  className="btn"
                  onClick={onImportWorkflow}
                >
                  Import workflow
                </button>
              )}
            </div>
            <div className="welcome-links">
              {!hasDocument && onNewWorkflow && (
                <button type="button" onClick={onNewWorkflow}>
                  New blank workflow
                </button>
              )}
              {onOpenHistory && (
                <button type="button" onClick={onOpenHistory}>
                  Run history
                </button>
              )}
              {onStartTour && (
                <button type="button" onClick={onStartTour}>
                  Take a guided tour
                </button>
              )}
            </div>
          </div>
          <ol className="workflow-guide" aria-label="How a workflow runs">
            <li>
              <strong>Inputs</strong>
              <span>Choose a file, change, or other starting data.</span>
            </li>
            <li>
              <strong>Workflow steps</strong>
              <span>Follow model calls and tool actions on the canvas.</span>
            </li>
            <li>
              <strong>Results</strong>
              <span>Inspect outputs, cost, and the run history.</span>
            </li>
          </ol>
        </section>
      </div>
    )
  }

  // React Flow needs each node tagged with its registered type.
  const typedNodes = nodes.map((n) => ({ ...n, type: 'workflow' }))
  const renderedEdges = edges.map((e) => ({
    ...e,
    animated: isWatching && liveNodes[e.target]?.status === 'running',
  }))

  return (
    <div className="canvas-grid relative h-full">
      <div className="absolute right-3 top-3 z-10 flex gap-1.5">
        <button
          type="button"
          className="btn"
          onClick={relayout}
          title="Re-layout workflow nodes"
        >
          Arrange steps
        </button>
      </div>
      <ReactFlow
        className="wee-flow"
        nodes={typedNodes}
        edges={renderedEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={(_, n) => selectNode(n.id)}
        onPaneClick={() => selectNode(null)}
        fitView
        fitViewOptions={READABLE_FIT_VIEW}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="transparent" gap={18} />
        <Controls
          className="wee-flow-controls"
          showInteractive={false}
          fitViewOptions={READABLE_FIT_VIEW}
        />
        <MiniMap
          pannable
          zoomable
          className="wee-flow-minimap"
          maskColor="color-mix(in srgb, var(--color-bg) 72%, transparent)"
          nodeColor="var(--color-surface-muted)"
          nodeStrokeColor="var(--color-border-strong)"
        />
      </ReactFlow>
    </div>
  )
}
