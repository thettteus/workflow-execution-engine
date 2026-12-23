import { useEffect, useRef, useState, type CSSProperties } from 'react'

import { Canvas } from './components/Canvas'
import { CommandPalette } from './components/CommandPalette'
import { EvaluationWorkspace } from './components/EvaluationWorkspace'
import { BranchWatches } from './components/BranchWatches'
import { DatasetView } from './components/DatasetView'
import { DocsView } from './components/DocsView'
import { WorkspaceDialog } from './components/WorkspaceDialog'
import { Inspector } from './components/Inspector'
import { NotificationCenter } from './components/NotificationCenter'
import { Orchestrator } from './components/Orchestrator'
import { ResizeHandle } from './components/ResizeHandle'
import { SettingsModal } from './components/SettingsModal'
import { TabBar } from './components/TabBar'
import { TemplateGallery } from './components/TemplateGallery'
import { Timeline, type ActivityView } from './components/Timeline'
import { Toolbar, type WorkspaceView } from './components/Toolbar'
import { usePersistedSize } from './core/resizable'
import { useThemeMode } from './core/theme'
import { useLive, type LiveStoreState } from './liveStore'
import { useWorkspace } from './store'
import { connectWorkspacePersistence, openLibraryDocument } from './workspacePersistence'

function startedRunId(state: LiveStoreState) {
  return state.live.state === 'idle' ? null : state.live.executionId
}

export default function App() {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<'models' | 'sources'>(
    'models',
  )
  const [helpOpen, setHelpOpen] = useState(false)
  const [watchesOpen, setWatchesOpen] = useState(false)
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('workflow')
  const [requestedRun, setRequestedRun] = useState<{ server: string; documentId: string } | null>(null)
  const [tourStep, setTourStep] = useState<number | null>(null)
  const [workflowDetailsFor, setWorkflowDetailsFor] = useState<string | null>(
    null,
  )
  const importInputRef = useRef<HTMLInputElement>(null)
  const detailsButtonRef = useRef<HTMLButtonElement>(null)
  const runButtonRef = useRef<HTMLButtonElement>(null)
  const serverUrl = useLive((s) => s.serverUrl)
  const loadedServer = useRef(serverUrl)
  const theme = useThemeMode()
  const [inspectorWidth, setInspectorWidth] = usePersistedSize(
    'wee.inspectorWidth',
    320,
    240,
    640,
  )
  const [timelineHeight, setTimelineHeight] = usePersistedSize(
    'wee.timelineHeight',
    192,
    120,
    600,
  )
  const [timelineMaximized, setTimelineMaximized] = useState(false)
  const [activityOpen, setActivityOpen] = useState(
    () => startedRunId(useLive.getState()) !== null,
  )
  const [activityView, setActivityView] = useState<ActivityView>('timeline')
  const [inspectorMaximized, setInspectorMaximized] = useState(false)
  const selectedNodeId = useWorkspace((s) => s.selectedNodeId)
  const activeDocumentId = useWorkspace((s) => s.activeDocumentId)
  const hasRunTabs = useLive((s) => s.tabs.length > 0)
  const runOnly =
    workspaceView === 'workflow' && activeDocumentId === null && hasRunTabs
  const dockOpen = activityOpen && workspaceView === 'workflow'
  const newDocument = useWorkspace((s) => s.newDocument)
  const selectNode = useWorkspace((s) => s.selectNode)
  const detailsOpen =
    selectedNodeId !== null ||
    (activeDocumentId !== null && activeDocumentId === workflowDetailsFor)

  useEffect(() => {
    const replace = loadedServer.current !== serverUrl
    loadedServer.current = serverUrl
    return connectWorkspacePersistence(serverUrl, replace)
  }, [serverUrl])

  useEffect(
    () =>
      useLive.subscribe((next, previous) => {
        // A run that waits for a person opens its review (REQ-UI-30).
        if (next.live.state === 'paused' && previous.live.state !== 'paused') {
          setActivityView('timeline')
          setActivityOpen(true)
          setTimelineMaximized(true)
          return
        }
        const id = startedRunId(next)
        if (id === startedRunId(previous)) return
        setActivityOpen(id !== null)
        setTimelineMaximized(false)
      }),
    [],
  )

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest('dialog[open]'))
        return
      if (!(e.metaKey || e.ctrlKey)) return

      const key = e.key.toLowerCase()
      if (key === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
        return
      }
      if (isEditableTarget(e.target)) return
      if (workspaceView !== 'workflow') return
      if (key === 'z') {
        e.preventDefault()
        useWorkspace.getState().undo()
        return
      }
      if (key === 'w' || key === 't') {
        e.preventDefault()
        useWorkspace
          .getState()
          .addStep(
            key === 'w'
              ? { name: 'ai-step' }
              : { name: 'run-command', tool: { toolName: 'terminal', input: {} } },
          )
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [workspaceView])

  // Run activity belongs to the Editor: opening it from another view brings the
  // person to the Editor instead of covering the dashboard or a report.
  function showActivity(view: ActivityView) {
    setActivityView(view)
    setActivityOpen(true)
    setWorkspaceView('workflow')
  }

  function closeDetails() {
    setWorkflowDetailsFor(null)
    setInspectorMaximized(false)
    selectNode(null)
    detailsButtonRef.current?.focus()
  }

  async function openSourceRun(id: string) {
    const live = useLive.getState()
    if (live.tabs.some((tab) => tab.id === id)) {
      live.switchTab(id)
    } else {
      await live.loadHistorical(id)
      const loaded = useLive.getState()
      if (loaded.audit?.executionId !== id) return false
      if (loaded.live.state === 'running')
        loaded.watch(id, loaded.audit.workflow.nodes.map((node) => node.id))
    }
    showActivity('timeline')
    return true
  }

  async function openSavedWorkflow(id: string, prepare: boolean) {
    const documentId = await openLibraryDocument(serverUrl, id)
    if (prepare) setRequestedRun({ server: serverUrl, documentId })
    else setWorkspaceView('workflow')
  }

  return (
    <div className="app-shell token-shell flex flex-col">
      <Toolbar
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenTemplates={() => {
          setWorkspaceView('workflow')
          setGalleryOpen(true)
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenSourceSettings={() => {
          setSettingsSection('sources')
          setSettingsOpen(true)
        }}
        onOpenHelp={() => setHelpOpen(true)}
        theme={theme.resolved}
        onToggleTheme={theme.toggleTheme}
        notificationsSlot={
          <NotificationCenter
            onReview={(id) =>
              void openSourceRun(id).then(
                (opened) => opened && setTimelineMaximized(true),
              )
            }
          />
        }
        importInputRef={importInputRef}
        workspaceView={workspaceView}
        onWorkspaceViewChange={setWorkspaceView}
        requestedRunFor={requestedRun?.server === serverUrl ? requestedRun.documentId : null}
        onCloseRequestedRun={() => setRequestedRun(null)}
        detailsButtonRef={detailsButtonRef}
        runButtonRef={runButtonRef}
        workflowDetailsOpen={detailsOpen}
        onToggleWorkflowDetails={
          activeDocumentId === null
            ? undefined
            : () => {
                if (detailsOpen) closeDetails()
                else setWorkflowDetailsFor(activeDocumentId)
              }
        }
      />
      {workspaceView === 'orchestrator' && (
        <Orchestrator
          onBrowse={() => setGalleryOpen(true)}
          onOpenWorkflow={openSavedWorkflow}
          onOpenRun={async (id) => {
            const opened = await openSourceRun(id)
            if (opened) setWorkspaceView('workflow')
            return opened
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenWatches={() => setWatchesOpen(true)}
          onOpenDrafts={() => {
            const workspace = useWorkspace.getState()
            const draft = workspace.documents.find((doc) => !doc.libraryId)
            if (draft) workspace.switchDocument(draft.id)
            setWorkspaceView('workflow')
          }}
        />
      )}
      {workspaceView === 'docs' && <DocsView />}
      {workspaceView === 'workflow' && (
        <TabBar
          onOpenRun={() => showActivity('timeline')}
          onOpenLibrary={runOnly ? () => setGalleryOpen(true) : undefined}
        />
      )}
      <div
        hidden={workspaceView !== 'workflow' || runOnly}
        className={
          workspaceView === 'workflow' && !runOnly
            ? 'relative flex min-h-0 flex-1'
            : 'hidden'
        }
      >
        <main
          className="workspace-canvas min-w-0 flex-1"
          data-details-open={detailsOpen}
          aria-label="Canvas"
        >
          <Canvas
            onBrowseTemplates={() => setGalleryOpen(true)}
            onImportWorkflow={() => importInputRef.current?.click()}
            onNewWorkflow={newDocument}
            onStartTour={() => setTourStep(0)}
            onOpenHistory={() => showActivity('history')}
            onOpenSettings={() => setSettingsOpen(true)}
            onWatchBranch={() => setWatchesOpen(true)}
          />
        </main>
        {detailsOpen && !inspectorMaximized && (
          <div className="hidden md:contents">
            <ResizeHandle
              axis="x"
              onDelta={(d) => setInspectorWidth(inspectorWidth - d)}
            />
          </div>
        )}
        <div
          id="workflow-details"
          className="inspector-dock"
          hidden={!detailsOpen}
          style={
            {
              '--inspector-width': inspectorMaximized
                ? '70vw'
                : `min(${inspectorWidth}px, 55vw)`,
            } as CSSProperties
          }
        >
          {detailsOpen && (
            <Inspector
              width="100%"
              actions={
                <PanelActions
                  maximized={inspectorMaximized}
                  onClose={closeDetails}
                  onToggleMaximize={() => setInspectorMaximized((m) => !m)}
                />
              }
            />
          )}
        </div>
      </div>
      <EvaluationWorkspace
        visible={workspaceView === 'evaluations'}
        onOpenSourceRun={openSourceRun}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenEditor={() => setWorkspaceView('workflow')}
      />
      <DatasetView visible={workspaceView === 'datasets'} onOpenSourceRun={openSourceRun} />
      {!runOnly && dockOpen && !timelineMaximized && (
        <ResizeHandle
          axis="y"
          onDelta={(d) => setTimelineHeight(timelineHeight - d)}
        />
      )}
      <div
        className={
          runOnly ? 'timeline-dock flex-1 min-h-0' : 'timeline-dock shrink-0'
        }
        data-expanded={runOnly || dockOpen}
        style={
          dockOpen && !runOnly
            ? { height: timelineMaximized ? '70dvh' : timelineHeight }
            : undefined
        }
      >
        <Timeline
          view={activityView}
          onViewChange={setActivityView}
          collapsed={!dockOpen && !runOnly}
          maximized={timelineMaximized || runOnly}
          onToggleMaximize={
            runOnly ? undefined : () => setTimelineMaximized((m) => !m)
          }
          onToggleCollapsed={
            runOnly
              ? undefined
              : () => {
                  setTimelineMaximized(false)
                  if (workspaceView !== 'workflow') {
                    setWorkspaceView('workflow')
                    setActivityOpen(true)
                  } else setActivityOpen((open) => !open)
                }
          }
        />
      </div>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onOpenTemplates={() => {
          setWorkspaceView('workflow')
          setGalleryOpen(true)
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        onOpenWatches={() => setWatchesOpen(true)}
        onPrepareRun={() => runButtonRef.current?.click()}
        onToggleTheme={theme.toggleTheme}
      />
      {watchesOpen && (
        <BranchWatches
          onClose={() => setWatchesOpen(false)}
          onBrowseTemplates={() => {
            setWatchesOpen(false)
            setWorkspaceView('workflow')
            setGalleryOpen(true)
          }}
          onOpenRun={async (id) => {
            setWatchesOpen(false)
            await useLive.getState().loadHistorical(id)
            showActivity('timeline')
          }}
        />
      )}
      <TemplateGallery
        open={galleryOpen}
        onOpenChange={setGalleryOpen}
        onWorkflowOpened={() => setWorkspaceView('workflow')}
      />
      <SettingsModal
        open={settingsOpen}
        initialSection={settingsSection}
        onOpenChange={(open) => {
          setSettingsOpen(open)
          if (!open) setSettingsSection('models')
        }}
      />
      {helpOpen && (
        <HelpModal
          onClose={() => setHelpOpen(false)}
          onStartTour={() => {
            setHelpOpen(false)
            setTourStep(0)
          }}
        />
      )}
      {tourStep !== null && (
        <GuidedTour
          step={tourStep}
          onStep={setTourStep}
          onTry={() => {
            setTourStep(null)
            if (tourStep === 0) setGalleryOpen(true)
            if (tourStep === 1) {
              if (runButtonRef.current && !runButtonRef.current.disabled)
                runButtonRef.current.click()
              else setGalleryOpen(true)
            }
            if (tourStep === 2) showActivity('history')
          }}
        />
      )}
    </div>
  )
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    target.isContentEditable
  )
}

function PanelActions({
  maximized,
  onClose,
  onToggleMaximize,
}: {
  maximized: boolean
  onClose: () => void
  onToggleMaximize: () => void
}) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="btn hidden h-8 w-8 items-center justify-center p-0 md:flex"
        onClick={onToggleMaximize}
        title={maximized ? 'Restore details width' : 'Expand details'}
        aria-label={maximized ? 'Restore details width' : 'Expand details'}
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
          <path
            d="M3.5 6V3.5H6M10 3.5h2.5V6M12.5 10v2.5H10M6 12.5H3.5V10"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      </button>
      <button type="button" className="btn" onClick={onClose}>
        Close details
      </button>
    </div>
  )
}

function HelpModal({
  onClose,
  onStartTour,
}: {
  onClose: () => void
  onStartTour: () => void
}) {
  return (
    <WorkspaceDialog title="Workspace help" onClose={onClose}>
      <div className="dialog-content help-sections help-grid">
        <section>
          <h3>Run a workflow</h3>
          <ol>
            <li>
              Browse templates or import a YAML or JSON workflow from the
              server’s workflow folder.
            </li>
            <li>
              To use a hosted or custom model, add its connection under Settings
              → Model providers.
            </li>
            <li>
              Choose Run and fill in any required inputs. Select a canvas step
              to view its output.
            </li>
          </ol>
        </section>
        <section>
          <h3>Read an execution</h3>
          <p>
            Timeline shows when each step ran. Logs show recorded events,
            Metrics shows usage and cost, and History opens previous runs.
          </p>
          <p>
            A Contract describes the expected output. Context Policy controls
            which earlier outputs a step can read. A cache hit reuses a recorded
            output.
          </p>
        </section>
        <section>
          <h3>Keyboard shortcuts</h3>
          <p>
            <kbd>Cmd/Ctrl + K</kbd> Open commands{' '}
            <span aria-hidden="true">·</span> <kbd>Cmd/Ctrl + Z</kbd> Undo
          </p>
        </section>
      </div>
      <div className="dialog-footer">
        <button type="button" className="btn btn-primary" onClick={onStartTour}>
          Take a guided tour
        </button>
      </div>
    </WorkspaceDialog>
  )
}

const tourStops = [
  {
    title: 'Choose a workflow',
    body: 'Start in Templates. Each option shows the task, what data you’ll need, and whether it can write changes.',
    action: 'Browse templates',
  },
  {
    title: 'Connect the services it needs',
    body: 'Click Run, choose a detected model, and supply the file or URL the workflow asks for. Use Connections to add a hosted model or a custom server.',
    action: 'Prepare run',
  },
  {
    title: 'Find the result',
    body: 'While a run is active, Timeline shows the steps and Logs shows recorded events. Open a past execution from History and select a step to see its output.',
    action: 'Open run history',
  },
]

function GuidedTour({
  step,
  onStep,
  onTry,
}: {
  step: number
  onStep: (step: number | null) => void
  onTry: () => void
}) {
  const stop = tourStops[step]
  const last = step === tourStops.length - 1
  return (
    <WorkspaceDialog
      title="Guided tour"
      description="From a template to a result in three steps"
      onClose={() => onStep(null)}
    >
      <div className="dialog-content tour">
        <ol className="tour-steps" aria-label="Tour steps">
          {tourStops.map((s, i) => (
            <li key={s.title}>
              <button
                type="button"
                aria-current={i === step ? 'step' : undefined}
                onClick={() => onStep(i)}
              >
                <span className="tour-step-number">{i + 1}</span>
                {s.title}
              </button>
            </li>
          ))}
        </ol>
        <section className="tour-stop" aria-live="polite">
          <p className="token-muted">
            Step {step + 1} of {tourStops.length}
          </p>
          <h3>{stop.title}</h3>
          <p>{stop.body}</p>
          <button type="button" className="btn" onClick={onTry}>
            {stop.action}
          </button>
        </section>
      </div>
      <div className="dialog-footer">
        <button
          type="button"
          className="btn"
          disabled={step === 0}
          onClick={() => onStep(step - 1)}
        >
          Back
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onStep(last ? null : step + 1)}
        >
          {last ? 'Finish' : 'Next'}
        </button>
      </div>
    </WorkspaceDialog>
  )
}
