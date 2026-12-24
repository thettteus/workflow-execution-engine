import { Activity, useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'

import { AssistantPanel } from './components/AssistantPanel'
import { Canvas } from './components/Canvas'
import { CommandPalette } from './components/CommandPalette'
import { EvaluationWorkspace } from './components/EvaluationWorkspace'
import { BranchWatches } from './components/BranchWatches'
import { DatasetView } from './components/DatasetView'
import { DocsView } from './components/DocsView'
import type { StepIconName } from './core/steps'
import { StepIcon } from './components/StepIcon'
import { WorkspaceDialog } from './components/WorkspaceDialog'
import { CrossIcon } from './components/fields'
import { Inspector } from './components/Inspector'
import { NotificationCenter } from './components/NotificationCenter'
import { Orchestrator } from './components/Orchestrator'
import { ResizeHandle } from './components/ResizeHandle'
import { SettingsModal, type SettingsPane } from './components/SettingsModal'
import { TabBar } from './components/TabBar'
import { TemplateGallery } from './components/TemplateGallery'
import { Timeline, type ActivityView } from './components/Timeline'
import { Dock } from './components/Dock'
import { Toolbar } from './components/Toolbar'
import { openStepPicker } from './core/stepPicker'
import { isEditableTarget, moveFocus, useEscape } from './core/keyboard'
import { documentName } from './core/labels'
import { stepLook } from './core/steps'
import { usePersistedSize } from './core/resizable'
import { useThemeMode } from './core/theme'
import { transition } from './core/transition'
import { views, type WorkspaceView } from './core/views'
import { useLive, type LiveStoreState } from './liveStore'
import { useLocalModels } from './modelSelection'
import { useWorkspace } from './store'
import {
  connectWorkspacePersistence,
  openLibraryDocument,
  persistDocument,
  queueDocumentEdit,
} from './workspacePersistence'

function startedRunId(state: LiveStoreState) {
  return state.live.state === 'idle' ? null : state.live.executionId
}

export default function App() {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsPane>(
    'models',
  )
  const [helpOpen, setHelpOpen] = useState(false)
  // Open beside the work where there is room for it, until the person hides it.
  const [assistantOpen, setAssistantOpen] = useState(
    () =>
      window.innerWidth >= 1200 &&
      localStorage.getItem('wee.assistant') !== 'hidden',
  )
  const [assistantAsked, setAssistantAsked] = useState(0)
  const [watchesOpen, setWatchesOpen] = useState(false)
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('workflow')
  // A run opened from its tab or the Orchestrator fills the Editor, and so does a
  // run of another workflow. One started here stays under the canvas it lights up.
  const [runView, setRunView] = useState(false)
  // Where a run was opened from, so Back and Esc return to the same place.
  const [runOrigin, setRunOrigin] = useState<{
    run: string
    view: WorkspaceView
    focus: Element | null
  } | null>(null)
  // A view keeps its state and scroll position after the first visit.
  const [visited, setVisited] = useState<WorkspaceView[]>([])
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
  const localModels = useLocalModels(serverUrl)
  const document = useWorkspace((s) =>
    s.documents.find((doc) => doc.id === s.activeDocumentId),
  )
  const workflowId = useWorkspace((s) => s.meta.id)
  const workflowName = documentName(document?.customLabel, workflowId)
  const selectedStep = useWorkspace(
    (s) => s.nodes.find((n) => n.id === s.selectedNodeId)?.data.node,
  )
  const [inspectorWidth, setInspectorWidth] = usePersistedSize(
    'wee.inspectorWidth',
    360,
    280,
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
  const activeRun = useLive((s) => s.activeTabId)
  const runOnly =
    workspaceView === 'workflow' &&
    hasRunTabs &&
    (runView || activeDocumentId === null)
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
        if (id !== null && !runIsOfThisWorkflow()) setRunView(true)
        setActivityOpen(id !== null)
        setTimelineMaximized(false)
      }),
    [],
  )

  // Opening a workflow by any route shows it instead of the run before it.
  useEffect(
    () =>
      useWorkspace.subscribe((next, previous) => {
        if (next.activeDocumentId !== previous.activeDocumentId) showWorkflow()
      }),
    [],
  )

  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', moveFocus)
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('keydown', moveFocus)
      window.removeEventListener('keydown', shortcut)
    }
  }, [])

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.target instanceof Element && e.target.closest('dialog[open]'))
      return
    // Matched by position: Option types a symbol on a Mac.
    if (e.altKey && !e.metaKey && !e.ctrlKey && !isEditableTarget(e.target)) {
      const next = views[Number(e.code.replace('Digit', '')) - 1]
      if (next) openView(next.id)
      else if (e.code === 'KeyA') showAssistant(!assistantOpen)
      else return
      e.preventDefault()
      return
    }
    if (!(e.metaKey || e.ctrlKey)) {
      if (isEditableTarget(e.target)) return
      if (e.key === '?') setHelpOpen(true)
      else if (
        e.key === 'a' &&
        workspaceView === 'workflow' &&
        !runOnly &&
        useWorkspace.getState().nodes.length > 0
      ) {
        e.preventDefault()
        openStepPicker({})
      }
      return
    }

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
  })

  // Run activity belongs to the Editor: opening it from another view brings the
  // person to the Editor instead of covering the dashboard or a report.
  function showActivity(view: ActivityView) {
    setActivityView(view)
    setActivityOpen(true)
    showView('workflow')
  }

  function showView(view: WorkspaceView) {
    setWorkspaceView(view)
    setVisited((all) => (all.includes(view) ? all : [...all, view]))
  }

  function openView(view: WorkspaceView) {
    if (view !== workspaceView) transition(() => showView(view))
  }

  function showWorkflow() {
    setRunView(false)
    // The panel under a canvas only shows a run of that workflow.
    if (!runIsOfThisWorkflow()) setActivityOpen(false)
  }

  function showAssistant(show: boolean) {
    flushSync(() => {
      setAssistantOpen(show)
      if (show) setAssistantAsked((n) => n + 1)
    })
    // Hiding it leaves the person on the button that brings it back.
    const at = window.document.activeElement
    if (!show && (at === window.document.body || at?.closest('#ai-assistant')))
      window.document
        .querySelector<HTMLElement>('.assistant-tab')
        ?.focus({ preventScroll: true })
    localStorage.setItem('wee.assistant', show ? 'open' : 'hidden')
  }

  function closeDetails() {
    setWorkflowDetailsFor(null)
    setInspectorMaximized(false)
    selectNode(null)
    detailsButtonRef.current?.focus()
  }

  // Back from a run: to the view that opened it, or to the workflow's canvas.
  const origin = runOrigin?.run === activeRun ? runOrigin : null
  const leaveRun = origin
    ? () => {
        // The row or bar that opened the run is on screen again by then.
        void transition(() => showView(origin.view), 'back').then(() => {
          if (origin.focus instanceof HTMLElement) origin.focus.focus()
        })
      }
    : activeDocumentId !== null
      ? () => transition(showWorkflow, 'back')
      : undefined
  useEscape(detailsOpen && workspaceView === 'workflow' && !runOnly, closeDetails)
  useEscape(dockOpen && timelineMaximized && !runOnly, () =>
    setTimelineMaximized(false),
  )
  useEscape(runOnly && leaveRun !== undefined, () => leaveRun?.())

  async function openSourceRun(id: string) {
    const from = { run: id, view: workspaceView, focus: window.document.activeElement }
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
    transition(() => {
      setRunView(true)
      setRunOrigin(from.view === 'workflow' ? null : from)
      showActivity('timeline')
    }, 'forward')
    return true
  }

  async function openSavedWorkflow(id: string, prepare: boolean) {
    const documentId = await openLibraryDocument(serverUrl, id)
    if (prepare) setRequestedRun({ server: serverUrl, documentId })
    else {
      // The canvas fits its steps when it mounts, and it just did so hidden.
      // Show the Editor first, then remount it to fit what the person sees.
      transition(() => {
        flushSync(() => showView('workflow'))
        useWorkspace.setState((s) => ({ arrangement: s.arrangement + 1 }))
        showWorkflow()
      }, 'forward')
      return
    }
    showWorkflow()
  }

  return (
    <div
      className={`app-shell token-shell${workspaceView === 'workflow' && !runOnly ? ' canvas-grid' : ''}`}
      style={
        {
          '--inspector-width': inspectorMaximized
            ? '70vw'
            : `min(${inspectorWidth}px, 55vw)`,
        } as CSSProperties
      }
    >
      <div
        className={
          workspaceView === 'workflow'
            ? `workspace-column editor-column${runOnly ? '' : ' canvas-column'}`
            : 'workspace-column'
        }
      >
      <Dock
        view={workspaceView}
        onViewChange={openView}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        theme={theme.resolved}
        onToggleTheme={theme.toggleTheme}
        notificationsSlot={
          <NotificationCenter
            reviewShown={dockOpen || runOnly}
            onOpenRun={(id) =>
              void openSourceRun(id).then(
                (opened) => opened && setTimelineMaximized(true),
              )
            }
          />
        }
      />
      <Toolbar
        tabs={
          workspaceView === 'workflow' && (
            <TabBar
              runShown={runOnly}
              onOpenWorkflow={showWorkflow}
              onOpenRun={() => {
                setRunView(true)
                showActivity('timeline')
              }}
              onOpenLibrary={
                activeDocumentId === null && runOnly
                  ? () => setGalleryOpen(true)
                  : undefined
              }
            />
          )
        }
        runShown={runOnly}
        onOpenTemplates={() => setGalleryOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenSourceSettings={() => {
          setSettingsSection('sources')
          setSettingsOpen(true)
        }}
        importInputRef={importInputRef}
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
      {visited.includes('orchestrator') && (
        <Activity mode={workspaceView === 'orchestrator' ? 'visible' : 'hidden'}>
        <Orchestrator
          onBrowse={() => setGalleryOpen(true)}
          onOpenWorkflow={openSavedWorkflow}
          onOpenRun={openSourceRun}
          onOpenSettings={(section) => {
            setSettingsSection(section)
            setSettingsOpen(true)
          }}
          onOpenWatches={() => setWatchesOpen(true)}
          onOpenDrafts={() => {
            const workspace = useWorkspace.getState()
            const draft = workspace.documents.find((doc) => !doc.libraryId)
            if (draft) workspace.switchDocument(draft.id)
            openView('workflow')
          }}
        />
        </Activity>
      )}
      {visited.includes('docs') && (
        <Activity mode={workspaceView === 'docs' ? 'visible' : 'hidden'}>
          <DocsView />
        </Activity>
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
            onDraft={() => showAssistant(true)}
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
        >
          {detailsOpen && (
            <Inspector
              width="100%"
              onAskAI={() => showAssistant(true)}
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
        onOpenEditor={() => openView('workflow')}
      />
      <DatasetView visible={workspaceView === 'datasets'} onOpenSourceRun={openSourceRun} />
      {workspaceView === 'workflow' && (
        <>
          {!runOnly && dockOpen && !timelineMaximized && (
            <ResizeHandle
              axis="y"
              onDelta={(d) => setTimelineHeight(timelineHeight - d)}
            />
          )}
          <div
            className={
              runOnly
                ? 'timeline-dock flex-1 min-h-0'
                : 'timeline-dock shrink-0'
            }
            data-expanded={runOnly || dockOpen}
            style={
              dockOpen && !runOnly
                ? { height: timelineMaximized ? '70dvh' : timelineHeight }
                : undefined
            }
          >
            <Timeline
              page={
                runOnly
                  ? {
                      onBack: leaveRun,
                      backLabel: origin
                        ? views.find(({ id }) => id === origin.view)?.label
                        : document && workflowName,
                    }
                  : undefined
              }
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
                      if (!activityOpen && !runIsOfThisWorkflow())
                        setActivityView('history')
                      setActivityOpen(!activityOpen)
                    }
              }
            />
          </div>
        </>
      )}
      </div>
      <AssistantPanel
        open={assistantOpen}
        focusRequest={assistantAsked}
        workflow={
          document
            ? {
                name: workflowName,
                libraryId: document.libraryId,
                // Only the Editor shows which step is selected.
                step:
                  workspaceView === 'workflow' && !runOnly && selectedStep
                    ? { id: selectedStep.id, icon: stepLook(selectedStep).icon }
                    : undefined,
              }
            : undefined
        }
        localServers={localModels.servers}
        beforeRevise={async () => {
          if (document)
            await queueDocumentEdit(serverUrl, document.id, () =>
              persistDocument(serverUrl, document.id),
            )
        }}
        onClearStep={() => selectNode(null)}
        onSaved={(id) => openSavedWorkflow(id, false)}
        onOpen={() => showAssistant(true)}
        onClose={() => showAssistant(false)}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onOpenTemplates={() => {
          showView('workflow')
          setGalleryOpen(true)
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        onDraft={() => showAssistant(true)}
        onOpenWatches={() => setWatchesOpen(true)}
        onPrepareRun={() => {
          flushSync(() => {
            showView('workflow')
            setRunView(false)
          })
          runButtonRef.current?.click()
        }}
        onToggleTheme={theme.toggleTheme}
      />
      {watchesOpen && (
        <BranchWatches
          onClose={() => setWatchesOpen(false)}
          onBrowseTemplates={() => {
            setWatchesOpen(false)
            showView('workflow')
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
        onWorkflowOpened={() => showView('workflow')}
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

function runIsOfThisWorkflow() {
  return useLive.getState().live.workflow === useWorkspace.getState().meta.id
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
        className="icon-button hidden md:grid"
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
      <button
        type="button"
        className="icon-button"
        onClick={onClose}
        title="Close details"
        aria-label="Close details"
      >
        <CrossIcon />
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
      <div className="dialog-content help-grid">
        <div>
          <section>
            <h3>Run a workflow</h3>
            <ol className="rows">
              {helpSteps.map((step, i) => (
                <li key={step}>
                  <span className="step-number">{i + 1}</span>
                  <p>{step}</p>
                </li>
              ))}
            </ol>
          </section>
          <section>
            <h3>Read an execution</h3>
            <dl className="rows">
              {helpTerms.map(([term, what]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
        <section>
          <h3>Keyboard shortcuts</h3>
          <dl className="rows help-keys">
            {shortcuts.map(([what, ...keys]) => (
              <div key={what}>
                <dt>{what}</dt>
                <dd>
                  {keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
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

const helpSteps = [
  'Browse templates, or import a YAML or JSON workflow from the server’s workflow folder.',
  'To use a hosted or custom model, add its connection under Settings → Model providers.',
  'Choose Run and fill in any required inputs. Select a canvas step to view its output.',
]

const helpTerms = [
  ['Timeline', 'When each step ran'],
  ['Logs', 'Every recorded event'],
  ['Metrics', 'Usage and cost'],
  ['History', 'Previous runs'],
  ['Contract', 'The output a step must return'],
  ['Context policy', 'Which earlier outputs a step can read'],
  ['Cache hit', 'A recorded output was used again'],
]

const shortcuts = [
  ['Open commands', 'Cmd/Ctrl', 'K'],
  ['Go to Editor, Orchestrator, Evaluations, Datasets or Docs', 'Alt/Option', '1 to 5'],
  ['Add a step in the Editor', 'A'],
  ['Show or hide the AI assistant', 'Alt/Option', 'A'],
  ['Undo a change to the workflow', 'Cmd/Ctrl', 'Z'],
  ['Move between controls, and use one', 'Tab', 'Enter'],
  ['Move inside tabs, lists and charts', 'Arrows', 'Home', 'End'],
  ['Leave a field, then close or go back one level', 'Esc'],
  ['Open this help', '?'],
]

const tourStops = [
  {
    title: 'Choose a workflow',
    body: 'Start in Templates. Each option shows the task, what data you’ll need, and whether it can write changes.',
    action: 'Browse templates',
    icon: 'app',
  },
  {
    title: 'Connect the services it needs',
    body: 'Click Run, choose a detected model, and supply the file or URL the workflow asks for. Use Connections to add a hosted model or a custom server.',
    action: 'Prepare run',
    icon: 'ai',
  },
  {
    title: 'Find the result',
    body: 'While a run is active, Timeline shows the steps and Logs shows recorded events. Open a past execution from History and select a step to see its output.',
    action: 'Open run history',
    icon: 'files',
  },
] satisfies { title: string; body: string; action: string; icon: StepIconName }[]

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
                <span className="step-number">{i + 1}</span>
                {s.title}
              </button>
            </li>
          ))}
        </ol>
        <section className="tour-stop" aria-live="polite">
          <StepIcon name={stop.icon} />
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
