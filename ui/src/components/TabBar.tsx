import { useSessions } from '../sessions'
import { RunTabs } from './RunTabs'
import { WorkspaceTabs } from './WorkspaceTabs'

// TabBar owns the single top tab row: open workflows, and the runs opened on a
// page of their own. A run started from a workflow lives in that workflow's
// panel, and its tab says how the run stands.
export function TabBar({ onOpenLibrary }: { onOpenLibrary?: () => void }) {
  const hasRunTabs = useSessions((s) => s.pages.length > 0)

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
        <WorkspaceTabs />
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
          <RunTabs />
        </div>
      )}
    </div>
  )
}
