import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useReactFlow,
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
import { PREVIEW_HEIGHT, STEP_WIDTH } from '../core/layout'
import { stepToFollow, useWorkspace } from '../store'
import { createFirstStepWorkflow } from '../workspacePersistence'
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
        <FollowingStepDock />
      </ReactFlow>
      <RemovedToast />
    </div>
  )
}

type WelcomeProps = {
  isNewTab: boolean
  savedDocument: boolean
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

  async function addFirstStep(choice: StepChoice) {
    if (pending) return
    setPending(choice.label)
    setError('')
    try {
      const workspace = useWorkspace.getState()
      if (savedDocument) {
        if (choice.kind === 'worker') workspace.addStep('worker')
        else workspace.addStep('tool', choice.tool, choice.input)
        if (choice === workspaceFiles) workspace.selectNode(null)
        return
      }
      const id =
        choice.kind === 'worker'
          ? 'ai-step'
          : choice === workspaceFiles
            ? 'list-files'
            : choice.tool
      await createFirstStepWorkflow(
        server,
        choice.label,
        choice.kind === 'worker'
          ? { id, worker: `${id}@1.0.0` }
          : { id, tool: { toolName: choice.tool, input: choice.input ?? {} } },
      )
      if (
        choice !== workspaceFiles &&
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
            Combine AI and tools to review changes, generate tests, or automate
            engineering work. See the inputs, results, and cost of each run.
          </p>
          <div className="welcome-actions">
            {onBrowseTemplates && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={onBrowseTemplates}
              >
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
                Branch watches
              </button>
            )}
          </div>
        </div>
        <div className="welcome-step-picker">
          <h2>Add your first step</h2>
          <StepChoices
            choices={FIRST_STEP_TYPES}
            onChoose={(choice) => void addFirstStep(choice)}
            disabled={Boolean(pending)}
          />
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

type StepChoice = { label: string; hint: string } & (
  | { kind: 'worker' }
  | { kind: 'tool'; tool: string; input?: Record<string, unknown> }
)

const workspaceFiles = {
  kind: 'tool',
  tool: 'filesystem',
  label: 'Files',
  hint: 'List files in the workspace. No model required.',
  input: { op: 'list', path: '.' },
} satisfies StepChoice

const STEP_TYPES: readonly StepChoice[] = [
  {
    kind: 'worker',
    label: 'AI step',
    hint: 'A model call checked against its contract',
  },
  {
    kind: 'tool',
    tool: 'terminal',
    label: 'Terminal',
    hint: 'Run a command in the workspace',
  },
  { kind: 'tool', tool: 'http', label: 'HTTP request', hint: 'Call an API' },
  {
    kind: 'tool',
    tool: 'filesystem',
    label: 'Files',
    hint: 'Read or write workspace files',
  },
  {
    kind: 'tool',
    tool: 'git',
    label: 'Git',
    hint: 'Diff, stage, or commit changes',
  },
]

const FIRST_STEP_TYPES = STEP_TYPES.map((choice) =>
  choice.kind === 'tool' && choice.tool === 'filesystem'
    ? workspaceFiles
    : choice,
)

function StepChoices({
  choices = STEP_TYPES,
  onChoose,
  disabled,
}: {
  choices?: readonly StepChoice[]
  onChoose: (type: StepChoice) => void
  disabled?: boolean
}) {
  return (
    <ul className="step-choices" aria-label="Step types">
      {choices.map((choice) => (
        <li key={choice.label}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChoose(choice)}
          >
            <span className="step-kind" aria-hidden="true">
              {choice.kind === 'worker' ? 'AI' : 'Tool'}
            </span>
            <span>
              <strong>{choice.label}</strong>
              <small>{choice.hint}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

// StepDock is the canvas's add-step control (REQ-UI-37): one button that opens
// the step types, so adding a step never depends on the command palette.
// Inside the flow, the dock brings each new step into view at the current zoom.
function FollowingStepDock() {
  const flow = useReactFlow()
  return (
    <StepDock
      onAdded={(id) => {
        const node = useWorkspace.getState().nodes.find((n) => n.id === id)
        if (!node) return
        void flow.setCenter(
          node.position.x + STEP_WIDTH / 2,
          node.position.y + PREVIEW_HEIGHT / 3,
          { zoom: flow.getZoom(), duration: 300 },
        )
      }}
    />
  )
}

function StepDock({ onAdded }: { onAdded?: (id: string) => void }) {
  const addStep = useWorkspace((s) => s.addStep)
  const after = useWorkspace(
    (s) => s.selectedNodeId ?? stepToFollow(s.nodes, s.edges),
  )
  const [open, setOpen] = useState(false)
  return (
    <div
      className="step-dock"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false)
      }}
    >
      {open && (
        <div className="step-dock-menu">
          {after && (
            <p className="step-dock-note">
              Connects after <span>{after}</span>
            </p>
          )}
          <StepChoices
            onChoose={(choice) => {
              if (choice.kind === 'worker') addStep('worker')
              else addStep('tool', choice.tool, choice.input)
              setOpen(false)
              const added = useWorkspace.getState().selectedNodeId
              if (added) onAdded?.(added)
            }}
          />
        </div>
      )}
      <button
        type="button"
        className="btn step-dock-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden="true">{open ? '×' : '+'}</span>
        {open ? 'Close' : 'Add step'}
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
