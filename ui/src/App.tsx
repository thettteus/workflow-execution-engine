import { useEffect, useRef, useState } from 'react'

import { Canvas } from './components/Canvas'
import { CommandPalette } from './components/CommandPalette'
import { WorkspaceDialog } from './components/WorkspaceDialog'
import { Inspector } from './components/Inspector'
import { NotificationCenter } from './components/NotificationCenter'
import { ResizeHandle } from './components/ResizeHandle'
import { SettingsModal } from './components/SettingsModal'
import { TabBar } from './components/TabBar'
import { TemplateGallery } from './components/TemplateGallery'
import { Timeline, type ActivityView } from './components/Timeline'
import { Toolbar } from './components/Toolbar'
import { usePersistedSize } from './core/resizable'
import { useThemeMode } from './core/theme'
import { useWorkspace } from './store'

// App is the single workspace — one screen, no router, no page navigation
// (VISION UI Philosophy). Toolbar on top, Canvas center, Inspector right,
// Timeline bottom, ⌘K command palette and the Template gallery over
// everything.
export default function App() {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [tourStep, setTourStep] = useState<number | null>(null)
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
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
  const [timelineMinimized, setTimelineMinimized] = useState(false)
  const [activityView, setActivityView] = useState<ActivityView>('timeline')
  const [inspectorMaximized, setInspectorMaximized] = useState(false)
  const [inspectorMinimized, setInspectorMinimized] = useState(false)
  const selectedNodeId = useWorkspace((s) => s.selectedNodeId)
  const hasNodes = useWorkspace((s) => s.nodes.length > 0)
  const newDocument = useWorkspace((s) => s.newDocument)
  const selectNode = useWorkspace((s) => s.selectNode)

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
      if (key === 'z') {
        e.preventDefault()
        useWorkspace.getState().undo()
        return
      }
      if (key === 'w' || key === 't') {
        e.preventDefault()
        addShortcutNode(key === 'w' ? 'worker' : 'tool')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function showActivity(view: ActivityView) {
    setActivityView(view)
    setTimelineMinimized(false)
  }

  return (
    <div className="app-shell token-shell flex flex-col">
      <Toolbar
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenTemplates={() => setGalleryOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        theme={theme.resolved}
        onToggleTheme={theme.toggleTheme}
        notificationsSlot={<NotificationCenter />}
        importInputRef={importInputRef}
        onOpenWorkflowDetails={() => setMobileDetailsOpen(true)}
      />
      <TabBar />
      <div className="relative flex min-h-0 flex-1">
        <main className="min-w-0 flex-1" aria-label="Canvas">
          <Canvas
            onBrowseTemplates={() => setGalleryOpen(true)}
            onImportWorkflow={() => importInputRef.current?.click()}
            onNewWorkflow={newDocument}
            onStartTour={() => setTourStep(0)}
            onOpenHistory={() => showActivity('history')}
          />
        </main>
        {hasNodes && (
          <div className="hidden md:contents">
            {!inspectorMinimized && !inspectorMaximized && (
              <ResizeHandle
                axis="x"
                onDelta={(d) => setInspectorWidth(inspectorWidth - d)}
              />
            )}
            {inspectorMinimized ? (
              <PanelRail
                side="right"
                onRestore={() => setInspectorMinimized(false)}
              />
            ) : (
              <Inspector
                width={inspectorMaximized ? '70vw' : inspectorWidth}
                actions={
                  <PanelActions
                    panel="right panel"
                    maximized={inspectorMaximized}
                    onMinimize={() => setInspectorMinimized(true)}
                    onToggleMaximize={() => setInspectorMaximized((m) => !m)}
                  />
                }
              />
            )}
          </div>
        )}
        {(selectedNodeId || mobileDetailsOpen) && (
          <div className="absolute inset-0 z-30 md:hidden">
            <Inspector
              width="100%"
              actions={
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setMobileDetailsOpen(false)
                    selectNode(null)
                  }}
                >
                  Close details
                </button>
              }
            />
          </div>
        )}
      </div>
      {!timelineMaximized && !timelineMinimized && (
        <ResizeHandle
          axis="y"
          onDelta={(d) => setTimelineHeight(timelineHeight - d)}
        />
      )}
      {timelineMinimized ? (
        <div className="flex h-9 shrink-0 items-center justify-end border-t border-neutral-200 bg-white px-2">
          <button
            type="button"
            className="btn flex h-7 w-7 items-center justify-center p-0"
            onClick={() => setTimelineMinimized(false)}
            title="Restore bottom panel"
            aria-label="Restore bottom panel"
          >
            <PanelIcon name="expand" />
          </button>
        </div>
      ) : (
        <div
          className="timeline-dock shrink-0"
          style={{ height: timelineMaximized ? '70dvh' : timelineHeight }}
        >
          <Timeline
            view={activityView}
            onViewChange={setActivityView}
            maximized={timelineMaximized}
            onToggleMaximize={() => setTimelineMaximized((m) => !m)}
            onToggleMinimize={() => {
              setTimelineMaximized(false)
              setTimelineMinimized(true)
            }}
          />
        </div>
      )}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onOpenTemplates={() => setGalleryOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        onToggleTheme={theme.toggleTheme}
      />
      <TemplateGallery open={galleryOpen} onOpenChange={setGalleryOpen} />
      <SettingsModal open={settingsOpen} onOpenChange={setSettingsOpen} />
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
            if (tourStep === 1) setSettingsOpen(true)
            if (tourStep === 2) showActivity('history')
          }}
        />
      )}
    </div>
  )
}

function addShortcutNode(kind: 'worker' | 'tool') {
  const workspace = useWorkspace.getState()
  const id = uniqueNodeId(kind, new Set(workspace.nodes.map((n) => n.id)))
  workspace.addNode(
    kind === 'worker'
      ? { id, worker: `${id}@1.0.0` }
      : { id, tool: { toolName: 'terminal', input: {} } },
  )
}

function uniqueNodeId(kind: string, taken: Set<string>): string {
  let i = 1
  while (taken.has(`${kind}-${i}`)) i++
  return `${kind}-${i}`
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
  panel,
  maximized,
  onMinimize,
  onToggleMaximize,
}: {
  panel: string
  maximized: boolean
  onMinimize: () => void
  onToggleMaximize: () => void
}) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="btn flex h-6 w-6 items-center justify-center p-0"
        onClick={onMinimize}
        title={`Minimize ${panel}`}
        aria-label={`Minimize ${panel}`}
      >
        <PanelIcon name="minimize" />
      </button>
      <button
        type="button"
        className="btn flex h-6 w-6 items-center justify-center p-0"
        onClick={onToggleMaximize}
        title={maximized ? `Restore ${panel}` : `Maximize ${panel}`}
        aria-label={maximized ? `Restore ${panel}` : `Maximize ${panel}`}
      >
        <PanelIcon name="expand" />
      </button>
    </div>
  )
}

function PanelRail({
  side,
  onRestore,
}: {
  side: 'right'
  onRestore: () => void
}) {
  return (
    <div className="flex w-9 shrink-0 items-start justify-center border-l border-neutral-200 bg-white p-1">
      <button
        type="button"
        className="btn flex h-7 w-7 items-center justify-center p-0"
        onClick={onRestore}
        title={`Restore ${side} panel`}
        aria-label={`Restore ${side} panel`}
      >
        <PanelIcon name="expand" />
      </button>
    </div>
  )
}

function PanelIcon({ name }: { name: 'minimize' | 'expand' }) {
  if (name === 'minimize') {
    return (
      <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
        <path
          d="M4 8h8"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.5"
        />
      </svg>
    )
  }
  return (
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
      <div className="dialog-content help-sections">
        <button
          type="button"
          className="btn btn-primary justify-self-start"
          onClick={onStartTour}
        >
          Take a guided tour
        </button>
        <section>
          <h3>Run a workflow</h3>
          <ol>
            <li>
              Browse templates or import a YAML or JSON workflow from the
              server’s workflow folder.
            </li>
            <li>
              If a template requires a provider, add it under Settings → Model
              providers.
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
    body: 'Use Settings to configure the model provider listed on the template. Then choose Run and supply the file or URL requested by the workflow.',
    action: 'Open Settings',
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
    <WorkspaceDialog title="Guided tour" onClose={() => onStep(null)} compact>
      <div className="dialog-content help-sections" aria-live="polite">
        <p>
          Step {step + 1} of {tourStops.length}
        </p>
        <section>
          <h3>{stop.title}</h3>
          <p>{stop.body}</p>
        </section>
        <button
          type="button"
          className="btn justify-self-start"
          onClick={onTry}
        >
          {stop.action}
        </button>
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
