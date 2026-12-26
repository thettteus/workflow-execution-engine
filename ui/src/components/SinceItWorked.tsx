import { useEffect, useState } from 'react'

import type { Audit, ExecutionSummary } from '../core/audit'
import {
  definitionChanges,
  definitionOfRun,
  lastThatWorked,
  type FileChange,
} from '../core/definitionChanges'
import { countChanges } from '../core/lineDiff'
import { fetchAudit, fetchExecutions } from '../liveClient'
import { useLive } from '../liveStore'
import { openRun } from '../sessions'
import { ChangesDialog } from './ChangesDialog'
import { DiffStat } from './DiffView'
import { when } from './eval/shared'
import { Icon } from './Icon'

/** The first question about a run that failed: what is different from the last
 *  one that worked. Says nothing when the workflow never worked. */
export function SinceItWorked({ audit }: { audit: Audit }) {
  const server = useLive((s) => s.serverUrl)
  const [found, setFound] = useState<{
    last: ExecutionSummary
    files: FileChange[]
  } | null>(null)
  const [viewing, setViewing] = useState(false)

  useEffect(() => {
    let left = false
    void (async () => {
      const last = lastThatWorked(
        await fetchExecutions(server),
        audit.executionId,
      )
      if (!last) return
      const files = definitionChanges(
        definitionOfRun(await fetchAudit(server, last.id)),
        definitionOfRun(audit),
      )
      if (!left) setFound({ last, files })
    })().catch(() => {
      // Only an aid: why the run failed is already on the page.
    })
    return () => {
      left = true
    }
  }, [server, audit])

  if (!found) return null
  const { last, files } = found
  const at = when(last.startedAt ?? '')
  const openLast = (
    <button type="button" className="btn" onClick={() => void openRun(last.id)}>
      <Icon name="open" />
      Open the run that worked
    </button>
  )
  return (
    <div className="run-since">
      <Icon name="history" />
      <p>
        <strong>
          {files.length > 0
            ? 'Changed since it last worked'
            : 'Nothing changed since it last worked'}
        </strong>{' '}
        {files.length > 0
          ? at
          : `${at}. Same workflow, AI steps, and inputs, so look at what they depend on.`}
      </p>
      {files.length > 0 ? (
        <>
          <DiffStat {...countChanges(files.flatMap((file) => file.hunks))} />
          <button type="button" className="btn" onClick={() => setViewing(true)}>
            <Icon name="view" />
            See changes
          </button>
        </>
      ) : (
        openLast
      )}
      {viewing && (
        <ChangesDialog
          title="Changed since it last worked"
          description={`This run compared with the one of ${at}.`}
          files={files}
          onClose={() => setViewing(false)}
        >
          {openLast}
        </ChangesDialog>
      )}
    </div>
  )
}
