import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useReactFlow,
  useStore,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useEffect, useState } from 'react'

import {
  initialFitView,
  OVERVIEW_MIN_ZOOM,
  READABLE_FIT_VIEW,
} from '../core/canvas'
import { useLive } from '../liveStore'
import { useLocalModels } from '../modelSelection'
import { useProviderKeys } from '../setupStatus'
import { closeStepPicker, openStepPicker, useStepPicker } from '../core/stepPicker'
import { stepActions, stepLook, type StepAction } from '../core/steps'
import { PREVIEW_HEIGHT, STEP_WIDTH } from '../core/layout'
import type { CanvasNode } from '../core/graph'
import { useWorkspace } from '../store'
import { createFirstStepWorkflow } from '../workspacePersistence'
import { PlusIcon, StepEdge } from './StepEdge'
import { StepIcon } from './StepIcon'
import { StepPicker } from './StepPicker'
import { WorkflowNode } from './WorkflowNode'

const nodeTypes: NodeTypes = { workflow: WorkflowNode }
const edgeTypes = { step: StepEdge }
const MINIMAP_MIN_STEPS = 8

// Canvas is the center pane: the workflow graph as a React Flow diagram, wired
// straight to the store. Editing here (drag, connect) mutates the same graph
// export reads — there is no separate canvas model.
export function Canvas({
  onDraft,
  onBrowseTemplates,
  onImportWorkflow,
  onStartTour,
  onNewWorkflow,
  onOpenHistory,
  onOpenSettings,
  onWatchBranch,
}: {
  onDraft?: () => void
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
  const savedDocument = useWorkspace((s) =>
    s.documents.some(
      (doc) => doc.id === s.activeDocumentId && Boolean(doc.libraryId),
    ),
  )
  const arrangement = useWorkspace((s) => s.arrangement)
  const edges = useWorkspace((s) => s.edges)
  const onNodesChange = useWorkspace((s) => s.onNodesChange)
  const onEdgesChange = useWorkspace((s) => s.onEdgesChange)
  const onConnect = useWorkspace((s) => s.onConnect)
  const selectNode = useWorkspace((s) => s.selectNode)
  const relayout = useWorkspace((s) => s.relayout)
  const removeNodes = useWorkspace((s) => s.removeNodes)

  // Data actively flowing into a node currently running a live execution
  // (REQ-UI-02's "animated edge flow") — a pure rendering overlay, never
  // written back into the canonical edge (which carries no `animated` field).
  const liveNodes = useLive((s) => s.live.nodes)
  const isWatching = useLive((s) => s.live.state !== 'idle')

  if (nodes.length === 0) {
    return (
      <div className="relative h-full">
        <Welcome
          isNewTab={Boolean(documentId)}
          savedDocument={savedDocument}
          onDraft={onDraft}
          onBrowseTemplates={onBrowseTemplates}
          onImportWorkflow={onImportWorkflow}
          onStartTour={onStartTour}
          onNewWorkflow={onNewWorkflow}
          onOpenHistory={onOpenHistory}
          onOpenSettings={onOpenSettings}
          onWatchBranch={onWatchBranch}
        />
        <RemovedToast />
      </div>
    )
  }

  // React Flow needs each node tagged with its registered type.
  const typedNodes = nodes.map((n) => ({ ...n, type: 'workflow' }))
  const renderedEdges = edges.map((e) => ({
    ...e,
    type: 'step',
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
    animated: isWatching && liveNodes[e.target]?.status === 'running',
  }))

  return (
    <div className="canvas-grid relative h-full">
      <div className="canvas-actions">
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
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={(_, n) => selectNode(n.id)}
        onPaneClick={() => selectNode(null)}
        // Deleting a step takes its connections with it as one undoable edit.
        onBeforeDelete={async ({ nodes: doomed }) => {
          if (doomed.length === 0) return true
          removeNodes(doomed.map((n) => n.id))
          return false
        }}
        minZoom={OVERVIEW_MIN_ZOOM}
        fitView
        fitViewOptions={initialFitView(nodes)}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="transparent" gap={18} />
        <Controls
          className="wee-flow-controls"
          orientation="horizontal"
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
            nodeColor={(n: CanvasNode) =>
              stepLook(n.data.node).kind === 'ai'
                ? 'var(--color-text)'
                : 'var(--color-surface-muted)'
            }
            nodeStrokeColor="var(--color-border-strong)"
          />
        )}
        <FollowNewStep />
      </ReactFlow>
      <StepDock />
      <StepPicker onAskAI={onDraft} />
      <RemovedToast />
    </div>
  )
}

type WelcomeProps = {
  isNewTab: boolean
  savedDocument: boolean
  onDraft?: () => void
  onBrowseTemplates?: () => void
  onImportWorkflow?: () => void
  onStartTour?: () => void
  onNewWorkflow?: () => void
  onOpenHistory?: () => void
  onOpenSettings?: () => void
  onWatchBranch?: () => void
}

function Welcome({
  isNewTab,
  savedDocument,
  onDraft,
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
  const modelReady =
    Object.values(keys ?? {}).some((key) => key.set) ||
    discovery.servers.some((item) => item.models.length > 0)
  const checking = !keys && discovery.status === 'searching'
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')

  async function addFirstStep(choice: StepAction) {
    if (pending) return
    setPending(choice.label)
    setError('')
    try {
      const workspace = useWorkspace.getState()
      if (savedDocument) {
        workspace.addStep({ name: choice.id, tool: choice.tool })
        if (choice.id === 'list-files') workspace.selectNode(null)
        return
      }
      const { id, tool } = choice
      await createFirstStepWorkflow(
        server,
        choice.label,
        tool ? { id, tool } : { id, worker: `${id}@1.0.0` },
      )
      if (
        id !== 'list-files' &&
        useLive.getState().serverUrl === server
      ) {
        useWorkspace.getState().selectNode(id)
      }
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : 'Could not create the workflow.',
      )
    } finally {
      setPending('')
    }
  }

  return (
    <div className="canvas-grid welcome-canvas">
      <section className="welcome-layout" aria-labelledby="welcome-title">
        <div className="welcome-copy">
          <h1 id="welcome-title">
            {isNewTab ? (
              <>
                Start your <span className="welcome-highlight">workflow</span>.
              </>
            ) : (
              <>
                Build <span className="welcome-highlight">workflows</span> you
                can <span className="welcome-highlight">audit</span>.
              </>
            )}
          </h1>
          <p>
            Describe what you need and review the workflow AI drafts, start from
            a template, or add steps yourself. See the inputs, results, and cost
            of each run.
          </p>
          <div className="welcome-actions">
            {onDraft && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={onDraft}
                disabled={!server.trim()}
              >
                Draft with AI
              </button>
            )}
            {onBrowseTemplates && (
              <button type="button" className="btn" onClick={onBrowseTemplates}>
                Browse templates
              </button>
            )}
            {onImportWorkflow && (
              <button type="button" className="btn" onClick={onImportWorkflow}>
                Import workflow
              </button>
            )}
          </div>
          <div className="welcome-links">
            {onStartTour && (
              <button type="button" onClick={onStartTour}>
                Take a guided tour
              </button>
            )}
            {!isNewTab && onNewWorkflow && (
              <button type="button" onClick={onNewWorkflow}>
                New blank workflow
              </button>
            )}
            {onOpenHistory && (
              <button type="button" onClick={onOpenHistory}>
                Run history
              </button>
            )}
            {onWatchBranch && (
              <button type="button" onClick={onWatchBranch}>
                GitHub watches
              </button>
            )}
          </div>
        </div>
        <div className="welcome-step-picker">
          <h2>Add your first step</h2>
          <ul className="step-choices" aria-label="Step types">
            {firstSteps.map((choice) => (
              <li key={choice.id}>
                <button
                  type="button"
                  disabled={Boolean(pending)}
                  onClick={() => void addFirstStep(choice)}
                >
                  <StepIcon name={choice.icon} />
                  <span>
                    <strong>{choice.label}</strong>
                    <small>
                      {choice.hint}
                      {choice.id === 'list-files' && '. No model required.'}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {pending && <p role="status">Saving workflow…</p>}
          {error && <p role="alert">{error}</p>}
          {onOpenSettings && (!server || (!checking && !modelReady)) && (
            <button
              type="button"
              className="welcome-settings"
              onClick={onOpenSettings}
            >
              {server ? 'Set up a model' : 'Connect to the workspace'}
            </button>
          )}
        </div>
      </section>
    </div>
  )
}

const firstSteps = ['ai-step', 'list-files', 'run-command', 'get-url', 'git-diff'].map(
  (id) => stepActions.find((action) => action.id === id)!,
)

// A new step comes into view at the current zoom, however it was added.
function FollowNewStep() {
  const flow = useReactFlow()
  const width = useStore((s) => s.width)
  // A panel that opens beside the canvas must not cover the step it is about.
  useEffect(() => {
    const { nodes, selectedNodeId } = useWorkspace.getState()
    const step = nodes.find((n) => n.id === selectedNodeId)
    if (!step || !width) return
    const { x, zoom } = flow.getViewport()
    const left = step.position.x * zoom + x
    if (left >= 0 && left + STEP_WIDTH * zoom <= width) return
    void flow.setCenter(
      step.position.x + STEP_WIDTH / 2,
      step.position.y + PREVIEW_HEIGHT / 3,
      { zoom, duration: 300 },
    )
  }, [flow, width])
  useEffect(
    () =>
      useWorkspace.subscribe((next, previous) => {
        if (
          next.activeDocumentId !== previous.activeDocumentId ||
          next.nodes.length !== previous.nodes.length + 1 ||
          next.selectedNodeId === previous.selectedNodeId
        )
          return
        const added = next.nodes.find((n) => n.id === next.selectedNodeId)
        if (!added) return
        // The settings open beside the canvas first and take part of its width.
        window.setTimeout(
          () =>
            void flow.setCenter(
              added.position.x + STEP_WIDTH / 2,
              added.position.y + PREVIEW_HEIGHT / 3,
              { zoom: flow.getZoom(), duration: 300 },
            ),
          60,
        )
      }),
    [flow],
  )
  return null
}

// StepDock is the canvas's add-step control (REQ-UI-37), so adding a step never
// depends on the command palette.
function StepDock() {
  const open = useStepPicker((s) => s.place !== null)
  return (
    <div className="step-dock">
      <button
        type="button"
        className="btn step-dock-toggle"
        data-step-picker
        aria-expanded={open}
        aria-keyshortcuts="A"
        onClick={() => (open ? closeStepPicker() : openStepPicker({}))}
      >
        <PlusIcon />
        Add step
      </button>
    </div>
  )
}

// RemovedToast offers to undo the last delete while nothing else has changed
// since, and clears itself after a few seconds.
function RemovedToast() {
  const ids = useWorkspace((s) =>
    s.removedSteps &&
    s.history[s.history.length - 1] === s.removedSteps.snapshot
      ? s.removedSteps.ids
      : null,
  )
  const undo = useWorkspace((s) => s.undo)
  useEffect(() => {
    if (!ids) return
    const timer = window.setTimeout(
      () => useWorkspace.setState({ removedSteps: null }),
      8000,
    )
    return () => window.clearTimeout(timer)
  }, [ids])
  if (!ids) return null
  return (
    <div className="step-toast" role="status">
      <span>Deleted {ids.length === 1 ? ids[0] : `${ids.length} steps`}</span>
      <button type="button" onClick={undo}>
        Undo
      </button>
    </div>
  )
}
