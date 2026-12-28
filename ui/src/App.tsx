import {
  Activity,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { flushSync } from 'react-dom'

import { connectHistory } from './assistantHistory'
import { connectNotes } from './assistantNotes'
import { connectNotice } from './assistantNotice'
import { propose, useAssistant } from './assistantStore'
import { useWorkspaceView } from './browserHistory'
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
import { ReviewPanel } from './components/ReviewPanel'
import { RunMark } from './components/RunMark'
import { SettingsModal, type SettingsPane } from './components/SettingsModal'
import { TabBar } from './components/TabBar'
import { TemplateGallery } from './components/TemplateGallery'
import { Timeline } from './components/Timeline'
import { Dock } from './components/Dock'
import { Toolbar } from './components/Toolbar'
import { openStepPicker } from './core/stepPicker'
import { isEditableTarget, moveFocus, useEscape } from './core/keyboard'
import { documentName } from './core/labels'
import { usePersistedSize } from './core/resizable'
import { useThemeMode } from './core/theme'
import { onScreen, transition } from './core/transition'
import { views, type WorkspaceView } from './core/views'
import { useKept } from './kept'
import { useLive } from './liveStore'
import { useLocalModels } from './modelSelection'
import {
  fitsBeside,
  inFront,
  raise,
  useArrangement,
  usePanels,
  useWindowWidth,
} from './panels'
import { showReview, useAnswer, useAside, usePending } from './review'
import {
  type ActivityView,
  connectSessions,
  editSession,
  leavePage,
  loadRun,
  placeRun,
  showPage,
  useSession,
  useSessions,
  workflowOf,
} from './sessions'
import { useWorkspace } from './store'
import {
  connectWorkspacePersistence,
  openLibraryDocument,
  persistDocument,
  queueDocumentEdit,
} from './workspacePersistence'

// Long enough to read "Approved".
const ANSWER_MS = 500

export default function App() {
  const serverUrl = useLive((s) => s.serverUrl)
  const loadedServer = useRef(serverUrl)
  useEffect(() => {
    const replace = loadedServer.current !== serverUrl
    loadedServer.current = serverUrl
    const stops = [
      connectWorkspacePersistence(serverUrl, replace),
      // Of the documents that were just opened.
      connectSessions(serverUrl),
      connectHistory(serverUrl),
      connectNotes(serverUrl),
      connectNotice(),
    ]
    return () => stops.forEach((stop) => stop())
  }, [serverUrl])
  // After the workflows of the last visit are open: it can go to one of them.
  const [workspaceView, showView] = useWorkspaceView()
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
  // What is open for this workflow. A run opened from its tab or another view
  // fills the Editor; one started here stays under the canvas it lights up.
  const session = useSession()
  const page = useSessions((s) => s.page)
  const [pageView, setPageView] = useKept<ActivityView>(`view ${page}`, 'timeline')
  // Where a run was opened from, so Back and Esc return to the same place.
  const [runOrigin, setRunOrigin] = useState<{
    run: string
    view: WorkspaceView
    focus: Element | null
  } | null>(null)
  // A view keeps its state and scroll position after the first visit.
  const [visited, setVisited] = useState([workspaceView])
  if (!visited.includes(workspaceView)) setVisited([...visited, workspaceView])
  const [requestedRun, setRequestedRun] = useState<{ server: string; documentId: string } | null>(null)
  const [tourStep, setTourStep] = useState<number | null>(null)
  const [workflowDetailsFor, setWorkflowDetailsFor] = useState<string | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const detailsButtonRef = useRef<HTMLButtonElement>(null)
  const runButtonRef = useRef<HTMLButtonElement>(null)
  const theme = useThemeMode()
  const localModels = useLocalModels(serverUrl)
  const document = useWorkspace((s) =>
    s.documents.find((doc) => doc.id === s.activeDocumentId),
  )
  const workflowId = useWorkspace((s) => s.meta.id)
  const workflowName = documentName(document?.customLabel, workflowId)
  const [inspectorWidth, setInspectorWidth] = usePersistedSize(
    'wee.inspectorWidth',
    360,
    280,
    640,
  )
  const [reviewWidth, setReviewWidth] = usePersistedSize(
    'wee.reviewWidth',
    480,
    360,
    900,
  )
  const [timelineHeight, setTimelineHeight] = usePersistedSize(
    'wee.timelineHeight',
    Math.min(340, Math.round(window.innerHeight * 0.45)),
    160,
    600,
  )
  const [sideMaximized, setSideMaximized] = useState(false)
  const selectedNodeId = useWorkspace((s) => s.selectedNodeId)
  const activeDocumentId = useWorkspace((s) => s.activeDocumentId)
  const runOnly = workspaceView === 'workflow' && page !== undefined
  const newDocument = useWorkspace((s) => s.newDocument)
  const selectNode = useWorkspace((s) => s.selectNode)
  const detailsOpen =
    selectedNodeId !== null ||
    (activeDocumentId !== null && activeDocumentId === workflowDetailsFor)
  // What the run on the canvas asks of the person. Put aside, it waits on the
  // card of its step.
  const pending = usePending()
  const [reviewAside, setReviewAside] = useAside(pending?.id)
  const reviewDue = pending !== null && !runOnly && !reviewAside
  const onCanvas = workspaceView === 'workflow' && !runOnly
  const windowWidth = useWindowWidth()
  const sideWidth = (side: 'review' | 'details') =>
    side === 'details' ? inspectorWidth : reviewWidth
  const front = usePanels((s) => s.front)
  const { side, assistant } = inFront(
    front,
    {
      review: reviewDue && onCanvas,
      details: detailsOpen && onCanvas,
      assistant: assistantOpen,
    },
    (side) => !sideMaximized && fitsBeside(windowWidth, sideWidth(side)),
  )
  const [reviewed, setReviewed] = useState<string>()
  const answer = useAnswer(reviewed)
  const at = useArrangement(
    {
      place: onCanvas ? `workflow ${activeDocumentId}` : workspaceView,
      side,
      wide: sideMaximized,
      assistant,
      run: !session.open ? 'closed' : session.maximized ? 'maximized' : 'open',
      details: detailsOpen,
      step: selectedNodeId,
      pending: reviewDue ? pending : null,
    },
    // An answered review says so before it leaves, also when the next one is
    // there: a second click on its button must not answer that one unread.
    answer ? ANSWER_MS : 0,
  )
  if (at.pending?.id !== reviewed) setReviewed(at.pending?.id)
  const dockOpen = at.run !== 'closed' && workspaceView === 'workflow'

  // A review comes to the front by itself, unless it would cover what the person
  // is writing. Then it says that it waits.
  const pendingId = pending?.id
  const onReview = useEffectEvent(() => {
    const field = window.document.activeElement
    if (isEditableTarget(field) && field!.closest('.inspector-dock > aside'))
      raise('details')
    // Its box has the focus long before there is something in it.
    else if (
      field instanceof HTMLTextAreaElement &&
      field.closest('#ai-assistant') &&
      field.value.trim() &&
      !fitsBeside(windowWidth, reviewWidth)
    )
      raise('assistant')
    else raise('review')
  })
  useLayoutEffect(() => {
    if (pendingId) onReview()
  }, [pendingId])

  // Something in the app has a request for AI ready to read and send.
  const onAsked = useEffectEvent(() => showAssistant(true))
  useEffect(
    () =>
      useAssistant.subscribe((next, previous) => {
        if (next.asked !== previous.asked) onAsked()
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
      else if (e.code === 'KeyA') showAssistant(!assistant)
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
  function showHistory() {
    leavePage()
    editSession({ open: true, view: 'history' })
    showView('workflow')
  }

  function openView(view: WorkspaceView) {
    if (view !== workspaceView) transition(() => showView(view))
  }

  function showAssistant(show: boolean) {
    const from = window.document.activeElement
    setAssistantOpen(show)
    if (show) {
      raise('assistant')
      setAssistantAsked((n) => n + 1)
    }
    // Hiding it leaves the person on the button that brings it back.
    else if (from === window.document.body || from?.closest('#ai-assistant'))
      void onScreen().then(() =>
        window.document
          .querySelector<HTMLElement>('.assistant-tab')
          ?.focus({ preventScroll: true }),
      )
    localStorage.setItem('wee.assistant', show ? 'open' : 'hidden')
  }

  function closeDetails() {
    setWorkflowDetailsFor(null)
    setSideMaximized(false)
    selectNode(null)
    detailsButtonRef.current?.focus()
  }

  function putReviewAside() {
    setReviewAside(true)
    setSideMaximized(false)
    void onScreen().then(() =>
      window.document
        .querySelector<HTMLElement>('.step-card-review')
        ?.focus({ preventScroll: true }),
    )
  }

  // Back from a run: to the view that opened it, or to the workflow's canvas.
  const origin = runOrigin?.run === page ? runOrigin : null
  const leaveRun = origin
    ? () => {
        // The row or bar that opened the run is on screen again by then.
        void transition(() => showView(origin.view), 'back').then(() => {
          if (origin.focus instanceof HTMLElement) origin.focus.focus()
        })
      }
    : activeDocumentId !== null
      ? () => transition(leavePage, 'back')
      : undefined
  useEscape(side === 'review', putReviewAside)
  useEscape(side === 'details', closeDetails)
  useEscape(dockOpen && session.maximized && !runOnly, () =>
    editSession({ maximized: false }),
  )
  useEscape(runOnly && leaveRun !== undefined, () => leaveRun?.())

  async function openSourceRun(id: string) {
    const from = { run: id, view: workspaceView, focus: window.document.activeElement }
    if (!(await loadRun(id))) return false
    void transition(() => {
      showPage(id)
      setRunOrigin(from.view === 'workflow' ? null : from)
      showView('workflow')
    }, 'forward')
    return true
  }

  /** From a notice to the workflow that has the run in its panel. */
  function openNoticed(id: string) {
    const owner = workflowOf(id)
    if (owner === undefined) return void openSourceRun(id)
    void transition(() => {
      if (owner) useWorkspace.getState().switchDocument(owner)
      leavePage()
      placeRun(id, owner)
      showView('workflow')
      showReview()
    })
  }

  /** The step the assistant names, on the canvas with its settings. */
  function showStep(id: string) {
    leavePage()
    openView('workflow')
    selectNode(id)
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
        leavePage()
      }, 'forward')
      return
    }
    leavePage()
  }

  return (
    <div
      className={`app-shell token-shell${workspaceView === 'workflow' && !runOnly ? ' canvas-grid' : ''}`}
      style={
        {
          '--inspector-width': at.wide
            ? '70cqw'
            : `min(${sideWidth(at.side ?? 'details')}px, 55cqw)`,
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
            runShown={workspaceView === 'workflow' && (!reviewDue || side !== null)}
            onOpenRun={openNoticed}
          />
        }
      />
      <Toolbar
        tabs={
          workspaceView === 'workflow' && (
            <TabBar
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
        workflowDetailsOpen={side === 'details'}
        onToggleWorkflowDetails={
          activeDocumentId === null
            ? undefined
            : () => {
                if (side === 'details') return closeDetails()
                if (!detailsOpen) setWorkflowDetailsFor(activeDocumentId)
                raise('details')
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
            ? 'canvas-row'
            : 'hidden'
        }
      >
        <main
          className="workspace-canvas min-w-0 flex-1"
          data-details-open={at.side !== null}
          data-reviewing={at.side === 'review'}
          aria-label="Canvas"
        >
          <Canvas
            onDraft={() => showAssistant(true)}
            onBrowseTemplates={() => setGalleryOpen(true)}
            onImportWorkflow={() => importInputRef.current?.click()}
            onNewWorkflow={newDocument}
            onStartTour={() => setTourStep(0)}
            onOpenHistory={showHistory}
            onOpenSettings={() => setSettingsOpen(true)}
            onWatchBranch={() => setWatchesOpen(true)}
            drafts={at.assistant}
            focus={
              (at.side === 'details' ? at.step : null) ??
              (at.pending ?? pending)?.nodeId
            }
          />
        </main>
        {at.side && !at.wide && (
          <div className="hidden md:contents">
            <ResizeHandle
              axis="x"
              onDelta={(d) =>
                at.side === 'details'
                  ? setInspectorWidth(inspectorWidth - d)
                  : setReviewWidth(reviewWidth - d)
              }
            />
          </div>
        )}
        <div
          id="workflow-details"
          className="inspector-dock"
          hidden={!at.side}
          data-maximized={at.wide}
        >
          {at.pending && at.side === 'details' && (
            <div className="review-waits">
              <RunMark state="paused" />
              <p className="review-panel-state">Waiting for your review</p>
              <button type="button" onClick={showReview}>
                Review
              </button>
            </div>
          )}
          {at.details && (
            <Activity mode={at.side === 'details' ? 'visible' : 'hidden'}>
            <Inspector
              width="100%"
              step={at.step}
              onAskAI={(step) =>
                document?.libraryId
                  ? propose(serverUrl, document.libraryId, { step })
                  : showAssistant(true)
              }
              actions={
                <PanelActions
                  what="details"
                  maximized={at.wide}
                  onClose={closeDetails}
                  onToggleMaximize={() => setSideMaximized((m) => !m)}
                />
              }
            />
            </Activity>
          )}
          {at.pending && (
            <Activity mode={at.side === 'review' ? 'visible' : 'hidden'}>
            <ReviewPanel
              of={at.pending}
              actions={
                <PanelActions
                  what="review"
                  maximized={at.wide}
                  onClose={putReviewAside}
                  onToggleMaximize={() => setSideMaximized((m) => !m)}
                />
              }
            />
            </Activity>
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
          {!runOnly && at.run === 'open' && (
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
            data-maximized={at.run === 'maximized'}
            style={
              dockOpen && !runOnly
                ? { height: at.run === 'maximized' ? '70dvh' : timelineHeight }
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
                      onShowStep: (id) => {
                        // The canvas shows this run then, not the one before.
                        void transition(() => {
                          placeRun(page)
                          leavePage()
                        }, 'back')
                        selectNode(id)
                      },
                    }
                  : undefined
              }
              view={runOnly ? pageView : session.view}
              onViewChange={
                runOnly ? setPageView : (view) => editSession({ view })
              }
              collapsed={!dockOpen && !runOnly}
              maximized={at.run === 'maximized' || runOnly}
              onToggleMaximize={
                runOnly
                  ? undefined
                  : () => editSession({ maximized: !session.maximized })
              }
              onToggleCollapsed={
                runOnly
                  ? undefined
                  : () =>
                      editSession({
                        open: !session.open,
                        maximized: false,
                        // With no run yet, the ones before are what there is.
                        ...(!session.open && !session.run
                          ? { view: 'history' }
                          : {}),
                      })
              }
            />
          </div>
        </>
      )}
      </div>
      <AssistantPanel
        open={at.assistant}
        focusRequest={assistantAsked}
        workflow={
          document
            ? { name: workflowName, libraryId: document.libraryId }
            : undefined
        }
        localServers={localModels.servers}
        beforeRevise={async () => {
          if (document)
            await queueDocumentEdit(serverUrl, document.id, () =>
              persistDocument(serverUrl, document.id),
            )
        }}
        onSaved={(id) => openSavedWorkflow(id, false)}
        onOpen={() => showAssistant(true)}
        onClose={() => showAssistant(false)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenStep={showStep}
        onOpenRun={openNoticed}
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
            leavePage()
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
          onOpenRun={(id) => {
            setWatchesOpen(false)
            void openSourceRun(id)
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
            if (tourStep === 2) showHistory()
          }}
        />
      )}
    </div>
  )
}

function PanelActions({
  what,
  maximized,
  onClose,
  onToggleMaximize,
}: {
  what: 'details' | 'review'
  maximized: boolean
  onClose: () => void
  onToggleMaximize: () => void
}) {
  const size = maximized ? `Restore ${what} width` : `Expand ${what}`
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="icon-button panel-size"
        onClick={onToggleMaximize}
        title={size}
        aria-label={size}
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
        title={what === 'review' ? 'Decide later' : 'Close details'}
        aria-label={`Close ${what}`}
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
