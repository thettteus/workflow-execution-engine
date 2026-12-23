import { useLive } from '../liveStore'
import { RunTabs } from './RunTabs'
import { WorkspaceTabs } from './WorkspaceTabs'

// TabBar owns the single top tab row: open workflow documents and open
// executions are different concepts backed by different stores, but render
// as one row with a divider between the two groups — this component is the
// one place that decides whether that divider shows, instead of a parent
// (App.tsx) reaching into both children's presence to lay them out.
export function TabBar({
  runShown,
  onOpenWorkflow,
  onOpenRun,
  onOpenLibrary,
}: {
  /** The active tab is a run, not a workflow. */
  runShown: boolean
  onOpenWorkflow: () => void
  onOpenRun: () => void
  onOpenLibrary?: () => void
}) {
  const hasRunTabs = useLive((s) => s.tabs.length > 0)

  return (
    <div className="editor-tabs" aria-label="Open work">
      <span className="workspace-mark" title="WEE" aria-hidden="true">
        <svg viewBox="0 0 20 20" fill="none">
          <path d="M5 6h10M5 6v8h10" stroke="currentColor" strokeWidth="1.4" />
          <path d="M3 4h4v4H3zm10 0h4v4h-4zm0 8h4v4h-4z" fill="currentColor" />
        </svg>
      </span>
      <div className="editor-tab-group" role="group" aria-label="Workflow tabs">
        {onOpenLibrary && (
          <button className="btn" type="button" onClick={onOpenLibrary}>
            Workflows &amp; templates
          </button>
        )}
        <WorkspaceTabs
          runShown={runShown}
          onOpenWorkflow={onOpenWorkflow}
          onOpenRun={onOpenRun}
        />
      </div>
      {hasRunTabs && (
        <div
          className="editor-tab-group editor-run-group"
          role="group"
          aria-label="Run tabs"
        >
          <span className="editor-tab-category" aria-hidden="true">
            Runs
          </span>
          <RunTabs runShown={runShown} onOpenRun={onOpenRun} />
        </div>
      )}
    </div>
  )
}
