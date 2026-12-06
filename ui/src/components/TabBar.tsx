import { useLive } from '../liveStore'
import { RunTabs } from './RunTabs'
import { WorkspaceTabs } from './WorkspaceTabs'

// TabBar owns the single top tab row: open workflow documents and open
// executions are different concepts backed by different stores, but render
// as one row with a divider between the two groups — this component is the
// one place that decides whether that divider shows, instead of a parent
// (App.tsx) reaching into both children's presence to lay them out.
export function TabBar({
  onOpenRun,
  onOpenLibrary,
}: {
  onOpenRun: () => void
  onOpenLibrary?: () => void
}) {
  const hasRunTabs = useLive((s) => s.tabs.length > 0)

  return (
    <div className="editor-tabs" aria-label="Open work">
      <div className="editor-tab-group" role="group" aria-label="Workflow tabs">
        {onOpenLibrary && (
          <button className="btn" type="button" onClick={onOpenLibrary}>
            Workflows &amp; templates
          </button>
        )}
        <WorkspaceTabs onOpenRun={onOpenRun} />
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
          <RunTabs onOpenRun={onOpenRun} />
        </div>
      )}
    </div>
  )
}
