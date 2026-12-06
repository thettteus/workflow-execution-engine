import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { ReactNode } from 'react'

import {
  initialFitView,
  OVERVIEW_MIN_ZOOM,
  READABLE_FIT_VIEW,
} from '../core/canvas'
import { useLive } from '../liveStore'
import { useLocalModels } from '../modelSelection'
import { useProviderKeys } from '../setupStatus'
import { useWorkspace } from '../store'
import { WorkflowNode } from './WorkflowNode'

const nodeTypes: NodeTypes = { workflow: WorkflowNode }
const MINIMAP_MIN_STEPS = 8

// Canvas is the center pane: the workflow graph as a React Flow diagram, wired
// straight to the store. Editing here (drag, connect) mutates the same graph
// export reads — there is no separate canvas model.
export function Canvas({
  onBrowseTemplates,
  onImportWorkflow,
  onStartTour,
  onNewWorkflow,
  onOpenHistory,
  onOpenSettings,
  onWatchBranch,
}: {
  onBrowseTemplates?: () => void
  onImportWorkflow?: () => void
  onStartTour?: () => void
  onNewWorkflow?: () => void
  onOpenHistory?: () => void
  onOpenSettings?: () => void
  onWatchBranch?: () => void
}) {
  const nodes = useWorkspace((s) => s.nodes)
  const documentId = useWorkspace((s) => s.activeDocumentId)
  const arrangement = useWorkspace((s) => s.arrangement)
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
      <Welcome
        isNewTab={Boolean(documentId)}
        onBrowseTemplates={onBrowseTemplates}
        onImportWorkflow={onImportWorkflow}
        onStartTour={onStartTour}
        onNewWorkflow={onNewWorkflow}
        onOpenHistory={onOpenHistory}
        onOpenSettings={onOpenSettings}
        onWatchBranch={onWatchBranch}
      />
    )
  }

  // React Flow needs each node tagged with its registered type.
  const typedNodes = nodes.map((n) => ({ ...n, type: 'workflow' }))
  const renderedEdges = edges.map((e) => ({
    ...e,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
    animated: isWatching && liveNodes[e.target]?.status === 'running',
  }))

  return (
    <div className="canvas-grid relative h-full">
      <div className="absolute right-3 top-3 z-10 flex gap-1.5">
        <button
          type="button"
          className="btn"
          onClick={relayout}
          title="Arrange steps by dependency and recenter the canvas"
        >
          Arrange steps
        </button>
      </div>
      <ReactFlow
        key={`${documentId}:${arrangement}`}
        className="wee-flow"
        nodes={typedNodes}
        edges={renderedEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={(_, n) => selectNode(n.id)}
        onPaneClick={() => selectNode(null)}
        minZoom={OVERVIEW_MIN_ZOOM}
        fitView
        fitViewOptions={initialFitView(nodes)}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="transparent" gap={18} />
        <Controls
          className="wee-flow-controls"
          showInteractive={false}
          fitViewOptions={{ ...READABLE_FIT_VIEW, minZoom: OVERVIEW_MIN_ZOOM }}
        />
        {/* A map of a small graph only covers its steps. */}
        {nodes.length > MINIMAP_MIN_STEPS && (
        <MiniMap
          pannable
          zoomable
          className="wee-flow-minimap"
          maskColor="color-mix(in srgb, var(--color-bg) 72%, transparent)"
          nodeColor="var(--color-surface-muted)"
          nodeStrokeColor="var(--color-border-strong)"
        />
        )}
      </ReactFlow>
    </div>
  )
}

type WelcomeProps = {
  isNewTab: boolean
  onBrowseTemplates?: () => void
  onImportWorkflow?: () => void
  onStartTour?: () => void
  onNewWorkflow?: () => void
  onOpenHistory?: () => void
  onOpenSettings?: () => void
  onWatchBranch?: () => void
}

// Welcome is the empty editor: one primary action, and a checklist that reads
// the server so the next thing to do is the one marked.
function Welcome({
  isNewTab,
  onBrowseTemplates,
  onImportWorkflow,
  onStartTour,
  onNewWorkflow,
  onOpenHistory,
  onOpenSettings,
  onWatchBranch,
}: WelcomeProps) {
  const server = useLive((s) => s.serverUrl)
  const keys = useProviderKeys(server)
  const discovery = useLocalModels(server)
  const ready = [
    ...Object.values(keys ?? {}).flatMap((k) => (k.set ? [k.label] : [])),
    ...discovery.servers.flatMap((s) => (s.models.length > 0 ? [s.label] : [])),
  ]
  const checking = !keys && discovery.status === 'searching'
  const modelReady = ready.length > 0

  return (
    <div className="canvas-grid welcome-canvas">
      <section className="welcome-layout" aria-labelledby="welcome-title">
        <div className="welcome-copy">
          <h1 id="welcome-title">
            {isNewTab ? 'Start this ' : 'Run your first '}
            <mark>workflow</mark>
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
              <button type="button" className="btn" onClick={onImportWorkflow}>
                Import workflow
              </button>
            )}
          </div>
          {onStartTour && (
            <div className="welcome-links">
              <button type="button" onClick={onStartTour}>
                Take a guided tour
              </button>
            </div>
          )}
        </div>
        <ol className="workflow-guide" role="list" aria-label="Get started">
          <GuideStep
            n={1}
            title="Connect a model"
            done={modelReady}
            current={!modelReady && !checking}
            edge
          >
            <span>
              {!server
                ? 'Set the server address in Settings.'
                : checking
                  ? 'Checking the server…'
                  : modelReady
                    ? `Ready: ${ready.join(', ')}`
                    : 'Add an API key, or start a local model server such as LM Studio or Ollama.'}
            </span>
            {onOpenSettings && !checking && (
              <button
                type="button"
                className="workflow-guide-action"
                onClick={onOpenSettings}
              >
                {modelReady ? 'Change in Settings' : 'Open Settings'}
              </button>
            )}
          </GuideStep>
          <GuideStep n={2} title="Choose a workflow" current={modelReady} edge>
            <span>Start from a template, or build one step by step.</span>
            {!isNewTab && onNewWorkflow && (
              <button
                type="button"
                className="workflow-guide-action"
                onClick={onNewWorkflow}
              >
                New blank workflow
              </button>
            )}
          </GuideStep>
          <GuideStep n={3} title="Run it and read the result">
            <span>
              Press Run, follow each step on the canvas, then open its outputs
              and cost.
            </span>
            {onOpenHistory && (
              <button
                type="button"
                className="workflow-guide-action"
                onClick={onOpenHistory}
              >
                Run history
              </button>
            )}
            {onWatchBranch && (
              <button
                type="button"
                className="workflow-guide-action"
                onClick={onWatchBranch}
              >
                Or start runs when a GitHub branch gets new commits
              </button>
            )}
          </GuideStep>
        </ol>
      </section>
    </div>
  )
}

function GuideStep({
  n,
  title,
  done = false,
  current = false,
  edge = false,
  children,
}: {
  n: number
  title: string
  done?: boolean
  current?: boolean
  edge?: boolean
  children: ReactNode
}) {
  return (
    <li data-current={current} aria-current={current ? 'step' : undefined}>
      <strong>
        <span className="workflow-guide-mark" data-done={done} aria-hidden="true">
          {done ? '✓' : n}
        </span>
        {title}
        {done && <span className="sr-only"> (done)</span>}
      </strong>
      {children}
      {edge && <span className="workflow-guide-edge" aria-hidden="true" />}
    </li>
  )
}
