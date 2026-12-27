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
        {/* The same drawing is in public/favicon.svg. */}
        <svg viewBox="0 0 32 32" fill="currentColor">
          <path d="M9.53 22.27 5.5 9.73H8.7L11.33 18.41H11.43L14.52 9.73H17.52L20.61 18.41H20.71L23.35 9.73H26.5L22.49 22.27H19.14L16.04 13.76H15.96L12.88 22.27Z" />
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
