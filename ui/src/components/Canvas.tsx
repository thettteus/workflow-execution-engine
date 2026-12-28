import {
  Background,
  ConnectionLineType,
  MarkerType,
  MiniMap,
  ReactFlow,
  useOnViewportChange,
  useReactFlow,
  useStore,
  type NodeTypes,
  type Viewport,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'

import {
  openingViewport,
  OVERVIEW_MIN_ZOOM,
  showsAStep,
  viewWithStep,
  wholeWorkflow,
} from '../core/canvas'
import type { Template } from '../core/audit'
import { useCanvasDraft } from '../canvasDraft'
import { useLive } from '../liveStore'
import { useLocalModels } from '../modelSelection'
import { useProviderKeys } from '../setupStatus'
import { closeStepPicker, openStepPicker, useStepPicker } from '../core/stepPicker'
import { stepActions, stepLook, type StepAction } from '../core/steps'
import { conditionLabel, workflowLabel } from '../core/labels'
import { COMPACT_HEIGHT, STEP_WIDTH } from '../core/layout'
import type { CanvasNode } from '../core/graph'
import { impliedEdges, routeEdges } from '../core/route'
import { arrangeSteps, editSession, sessionOf } from '../sessions'
import { useWorkspace } from '../store'
import { usePointedStep, useWatchedRun } from '../watchedRun'
import { createFirstStepWorkflow, watchRecording } from '../workspacePersistence'
import { DraftBar, DraftCanvas } from './DraftCanvas'
import { PlusIcon, StepEdge } from './StepEdge'
import { StepIcon } from './StepIcon'
import { StepPicker } from './StepPicker'
import { WorkflowNode } from './WorkflowNode'
import { Icon } from './Icon'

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
  focus,
  drafts = false,
}: {
  onDraft?: () => void
  onBrowseTemplates?: () => void
  onImportWorkflow?: () => void
  onStartTour?: () => void
  onNewWorkflow?: () => void
  onOpenHistory?: () => void
  onOpenSettings?: () => void
  onWatchBranch?: () => void
  /** The step to keep in view: the one a panel is about, or that waits. */
  focus?: string
  /** The assistant is open: the draft that waits in it shows here. */
  drafts?: boolean
}) {
  const waiting = useCanvasDraft()
  const draft = drafts ? waiting : undefined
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
  const removeNodes = useWorkspace((s) => s.removeNodes)

  // Data actively flowing into a node currently running a live execution
  // (REQ-UI-02's "animated edge flow") — a pure rendering overlay, never
  // written back into the canonical edge (which carries no `animated` field).
  const liveNodes = useLive((s) => s.live.nodes)
  const isWatching = useWatchedRun()
  const runOver = useLive(
    (s) => isWatching && s.live.state !== 'running' && s.live.state !== 'paused',
  )
  const implied = useMemo(() => impliedEdges(edges), [edges])
  const routes = useMemo(
    () =>
      routeEdges(
        new Map(
          nodes.map((n) => [
            n.id,
            {
              ...n.position,
              width: STEP_WIDTH,
              height: n.measured?.height ?? COMPACT_HEIGHT,
            },
          ]),
        ),
        // The lines always on screen choose their way first.
        [...edges].sort((a, b) => +implied.has(a.id) - +implied.has(b.id)),
      ),
    [nodes, edges, implied],
  )
  // React Flow needs each node tagged with its registered type.
  const typedNodes = useMemo(
    () => nodes.map((n) => ({ ...n, type: 'workflow' })),
    [nodes],
  )
  const chosen = useWorkspace((s) => s.selectedNodeId)
  const [pointed, setPointed] = useState<string | null>(null)
  const active = pointed ?? chosen

  if (draft?.shown)
    return (
      <div className="canvas-grid relative h-full">
        <DraftCanvas turn={draft.turn} libraryId={draft.libraryId} />
        <DraftBar turn={draft.turn} shown />
      </div>
    )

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

  const renderedEdges = edges.map((e) => {
    // A step runs only when every connection into it held, so a connection was
    // followed exactly when its target started.
    const started =
      isWatching && (liveNodes[e.target]?.status ?? 'pending') !== 'pending'
    const run: 'taken' | 'not-taken' | undefined = started
      ? 'taken'
      : runOver
        ? 'not-taken'
        : undefined
    const condition = e.data?.condition
    const linked = e.source === active || e.target === active
    const quiet = implied.has(e.id) && !condition && !linked
    const focus: 'on' | 'off' | undefined = linked ? 'on' : active ? 'off' : undefined
    return {
      ...e,
      type: 'step',
      data: { ...e.data, route: routes.get(e.id), run, quiet, focus },
      ariaLabel: `${e.source} to ${e.target}${condition ? `, ${conditionLabel(condition)}` : ''}${
        run === 'taken' ? ', followed' : run ? ', not followed' : ''
      }`,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        // Drawn in canvas units, so a thicker line keeps the same arrow.
        markerUnits: 'userSpaceOnUse',
        width: 22,
        height: 22,
        color:
          run === 'taken' || linked
            ? 'var(--color-text)'
            : 'var(--color-wire)',
      },
      animated: started && liveNodes[e.target]?.status === 'running',
    }
  })

  return (
    <div className="canvas-grid relative h-full">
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
        onNodeMouseEnter={(_, n) => setPointed(n.id)}
        onNodeMouseLeave={() => setPointed(null)}
        onPaneClick={() => selectNode(null)}
        // Deleting a step takes its connections with it as one undoable edit.
        onBeforeDelete={async ({ nodes: doomed }) => {
          if (doomed.length === 0) return true
          removeNodes(doomed.map((n) => n.id))
          return false
        }}
        connectionLineType={ConnectionLineType.SmoothStep}
        minZoom={OVERVIEW_MIN_ZOOM}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="transparent" gap={18} />
        {nodes.length > MINIMAP_MIN_STEPS && <Overview />}
        <CanvasToolbar />
        <CanvasView focus={focus} />
      </ReactFlow>
      {draft && <DraftBar turn={draft.turn} shown={false} />}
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
  const loadTemplates = useLive((s) => s.loadTemplates)
  const offerRecording =
    keys !== null && discovery.status !== 'searching' && !modelReady
  const demo = useLive((s) =>
    offerRecording ? s.templates.find((template) => template.recorded) : undefined,
  )
  useEffect(() => {
    if (offerRecording) void loadTemplates()
  }, [offerRecording, server, loadTemplates])
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')

  async function addFirstStep(choice: StepAction) {
    if (pending) return
    setPending('Saving workflow…')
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

  async function watchDemo(template: Template) {
    setPending('Opening the recorded run…')
    setError('')
    try {
      await watchRecording(server, template)
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : 'Could not open the recorded run.',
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
            {demo && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void watchDemo(demo)}
                disabled={Boolean(pending)}
              >
                <Icon name="play" />
                Watch a recorded run
              </button>
            )}
            {onDraft && (
              <button
                type="button"
                className={demo ? 'btn' : 'btn btn-primary'}
                onClick={onDraft}
                disabled={!server.trim()}
              >
                <Icon name="ai" />
                Draft with AI
              </button>
            )}
            {onBrowseTemplates && (
              <button type="button" className="btn" onClick={onBrowseTemplates}>
                <Icon name="templates" />
                Browse templates
              </button>
            )}
            {onImportWorkflow && (
              <button type="button" className="btn" onClick={onImportWorkflow}>
                <Icon name="folder" />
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
          {pending && <p role="status">{pending}</p>}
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

// Where the canvas looks. A workflow opens where the person left it, else framed,
// and is framed again when the space changes height, such as when Run activity
// opens. The step in focus is brought into view without changing that place: when
// its panel closes, the canvas goes back to it. Only the person changes it, by
// moving the canvas or adding a step.
function CanvasView({ focus }: { focus?: string }) {
  const flow = useReactFlow()
  const documentId = useWorkspace((s) => s.activeDocumentId) ?? ''
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  const box = useStore((s) => s.domNode)
  const last = useRef<{
    width: number
    height: number
    window: number
    /** The place of the person. */
    home: Viewport
    /** Where it looks now. */
    view: Viewport
    until: number
  } | null>(null)

  useOnViewportChange({
    onEnd: (now) => {
      const at = last.current
      if (!at || Date.now() < at.until) return
      if (
        Math.abs(at.view.x - now.x) <= 1 &&
        Math.abs(at.view.y - now.y) <= 1 &&
        Math.abs(at.view.zoom - now.zoom) <= 0.001
      )
        return
      at.view = at.home = now
      editSession({ viewport: now }, documentId)
    },
  })

  const show = useEffectEvent((id: string | null | undefined, added = false) => {
    if (!width || !height || !box?.clientWidth) return
    const before = last.current
    const { nodes } = useWorkspace.getState()
    const sameHeight =
      before?.height === height && before.window === window.innerWidth
    const { viewport: left, framed } = sessionOf(documentId)
    // A panel that was opened since changes the width, and not what fits it.
    const space = `${window.innerWidth}×${height}, ${nodes.length} steps`
    let home: Viewport
    // The steps may be somewhere else since the last visit.
    if (left && (before || showsAStep(nodes, left, width, height))) home = left
    // A panel beside the canvas takes some of its width and moves nothing.
    else if (before && sameHeight) home = before.home
    else if (!before && framed?.space === space) home = framed.view
    else {
      home = openingViewport(nodes, width, height)
      editSession({ framed: { view: home, space } }, documentId)
    }
    const step = nodes.find((n) => n.id === id)
    // From step to step in the same space, it moves from where it is.
    const from = before && sameHeight && before.width === width ? before.view : home
    const view = step ? viewWithStep(step, from, width, height) : home
    if (added) editSession({ viewport: view }, documentId)
    last.current = {
      width,
      height,
      window: window.innerWidth,
      home: added ? view : home,
      view,
      until: Date.now() + 400,
    }
    void flow.setViewport(view, {
      duration: before ? 260 : 0,
      // The other way zooms out and back in on the way.
      interpolate: 'linear',
    })
  })

  useEffect(() => show(focus), [flow, documentId, width, height, box, focus])
  // A step is not hidden while its part of the log is open.
  useEffect(
    () => usePointedStep.subscribe(({ id, bring }) => bring && show(id)),
    [],
  )
  useEffect(
    () =>
      useWorkspace.subscribe((next, previous) => {
        if (
          next.activeDocumentId === previous.activeDocumentId &&
          next.nodes.length === previous.nodes.length + 1 &&
          next.selectedNodeId !== previous.selectedNodeId
        )
          show(next.selectedNodeId, true)
      }),
    [],
  )
  return null
}

/** Overview is a small map, shown only while some step is out of view. */
function Overview() {
  const needed = useStore(({ nodes, transform: [x, y, zoom], width, height }) =>
    nodes.some(({ position, measured }) => {
      const left = position.x * zoom + x
      const top = position.y * zoom + y
      return (
        left < 0 ||
        top < 0 ||
        left + STEP_WIDTH * zoom > width ||
        top + (measured?.height ?? COMPACT_HEIGHT) * zoom > height
      )
    }),
  )
  if (!needed) return null
  return (
    <MiniMap
      pannable
      zoomable
      className="wee-flow-minimap"
      style={{ width: 168, height: 108 }}
      maskColor="color-mix(in srgb, var(--color-canvas) 72%, transparent)"
      nodeColor={(n: CanvasNode) =>
        stepLook(n.data.node).kind === 'ai'
          ? 'var(--color-ai)'
          : 'var(--color-border-strong)'
      }
      nodeBorderRadius={12}
    />
  )
}

// CanvasToolbar holds what acts on the whole canvas. Adding a step stays in
// view, so it never depends on the command palette (REQ-UI-37).
function CanvasToolbar() {
  const flow = useReactFlow()
  const zoom = useStore((s) => Math.round(s.transform[2] * 100))
  const height = useStore((s) => s.height)
  const open = useStepPicker((s) => s.place !== null)
  const move = { duration: 180 }
  const tools = [
    ['Zoom out', 'M3.5 8h9', () => flow.zoomOut(move)],
    ['Zoom in', 'M8 3.5v9M3.5 8h9', () => flow.zoomIn(move)],
    [
      'Show every step',
      'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
      () => flow.fitView({ ...wholeWorkflow(height), ...move }),
    ],
    [
      'Arrange steps',
      'M2 6.5h3.5v3H2zM10.5 2.5H14v3h-3.5zM10.5 10.5H14v3h-3.5zM5.5 8H8M10.5 4H8v8h2.5',
      arrangeSteps,
    ],
  ] as const
  const button = ([label, path, run]: (typeof tools)[number]) => (
    <button key={label} type="button" className="canvas-tool" aria-label={label} title={label} onClick={() => void run()}>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
  )
  return (
    <div className="step-dock" role="group" aria-label="Canvas tools">
      {button(tools[0])}
      <button
        type="button"
        className="canvas-tool canvas-zoom"
        aria-label={`Zoom ${zoom}%. Return to 100%`}
        title="Return to 100%"
        onClick={() => void flow.zoomTo(1, move)}
      >
        {zoom}%
      </button>
      {tools.slice(1).map(button)}
      <button
        type="button"
        className="step-dock-toggle"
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
      <span>Deleted {ids.length === 1 ? workflowLabel(ids[0]) : `${ids.length} steps`}</span>
      <button type="button" onClick={undo}>
        Undo
      </button>
    </div>
  )
}
