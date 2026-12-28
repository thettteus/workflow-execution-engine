import { useState } from 'react'

import { publishedLink } from '../core/artifactPresentation'
import { useNow } from '../core/now'
import { bundleUrl, fetchRunCommand } from '../liveClient'
import { useLive } from '../liveStore'
import { replaceRun } from '../sessions'
import { useChangedSinceRun, useStoppedRun } from '../stoppedRun'
import { CommandDialog } from './CommandDialog'
import { Menu } from './Menu'
import { Icon } from './Icon'
import { OpenPage } from './OpenPage'
import { RaiseLimit } from './Recovery'

// RunControls is the durable control plane made visible (M2.2, REQ-CTRL-03): it
// acts on the execution the Run monitor is currently showing (live or loaded
// from History). While a run is in flight it offers Cancel and a live progress
// + liveness readout; once terminal it offers Resume (continue the same
// execution, reusing finished nodes), Re-run (a fresh execution reusing cache),
// Clear cache, and Export bundle. Every action goes through wee serve — nothing
// here re-derives engine state (PRIN-02). `brief` leaves what the closed bar has
// room for: stop the run, or go on with it.
export function RunControls({ brief = false }: { brief?: boolean }) {
  const connected = useLive((s) => s.connected)
  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const serverUrl = useLive((s) => s.serverUrl)
  const recorded = useLive((s) => s.recorded)
  const lastEventAt = useLive((s) => s.lastEventAt)
  const cancel = useLive((s) => s.cancel)
  const retry = useLive((s) => s.retry)
  const reexecute = useLive((s) => s.reexecute)
  const clearNodeCache = useLive((s) => s.clearNodeCache)

  const [cacheAction, setCacheAction] = useState<{
    run: string
    state: 'clearing' | 'cleared'
  } | null>(null)
  const [commandFor, setCommandFor] = useState<string | null>(null)
  const execId = live.executionId || audit?.executionId || null

  const now = useNow(connected, 1000)
  const { resumable, limit } = useStoppedRun()
  const changed = useChangedSinceRun()

  // The next run recomputes the steps cleared here.
  async function clearCache(run: string) {
    setCacheAction({ run, state: 'clearing' })
    await clearNodeCache()
    const failed = Boolean(useLive.getState().error)
    setCacheAction((current) =>
      current?.run === run
        ? failed
          ? null
          : { run, state: 'cleared' }
        : current,
    )
  }

  if (!execId) return null
  // The server has no such run, so there is nothing else to do with it.
  if (recorded)
    return (
      recorded.skip && (
        <button
          type="button"
          className="btn shrink-0"
          onClick={recorded.skip}
          title="Show the rest of the recording at once"
        >
          <Icon name="resume" />
          Skip
        </button>
      )
    )

  const cacheStatus = cacheAction?.run === execId ? cacheAction.state : null
  const idleMs = connected && lastEventAt ? now - lastEventAt : 0
  // One that waits for a person is not over: its review decides what comes next.
  const terminal =
    !connected && !['idle', 'running', 'paused'].includes(live.state)
  const page = audit?.executionId === execId ? publishedLink(audit) : undefined

  if (brief && !connected && !resumable && !page) return null

  return (
    <div className="run-actions">
      <div
        className="action-cluster"
        role="group"
        aria-label="Execution controls"
      >
        {!brief && idleMs > 3000 && (
          <span className="run-waiting">
            Last update {Math.round(idleMs / 1000)}s ago
          </span>
        )}
        {connected && (
          <button
            type="button"
            className="btn shrink-0"
            onClick={() => void cancel()}
            title="Cancel this run"
          >
            <Icon name="stop" />
            Cancel
          </button>
        )}
        {resumable && changed && (
          <span
            className="run-waiting"
            title="A step that failed changed after this run, which keeps the workflow it started with. A new run uses the change."
          >
            Step changed
          </span>
        )}
        {limit && !changed && <RaiseLimit limit={limit} brief />}
        {resumable && !limit && !changed && (
          <button
            type="button"
            className="btn shrink-0"
            onClick={() => void retry()}
            title="Continue this run with the Settings you have now. Finished steps are kept. A change to the workflow needs a new run."
          >
            <Icon name="resume" />
            Resume
          </button>
        )}
        {terminal && page && <OpenPage href={page} />}
        {terminal && !brief && (
          <button
            type="button"
            className="btn shrink-0"
            onClick={() =>
              void reexecute().then((id) => id && replaceRun(execId, id))
            }
            title="Run the same workflow and inputs again, with the Settings you have now. A change to the workflow needs a new run."
          >
            <Icon name="refresh" />
            Re-run
          </button>
        )}
      </div>
      {cacheStatus && (
        <span className="action-success" role="status">
          {cacheStatus === 'clearing' ? 'Clearing cache…' : 'Run cache cleared'}
        </span>
      )}
      {!brief && (
        <Menu
          label="More run actions"
          items={[
            ...(terminal
              ? [
                  {
                    label: 'Clear run cache',
                    icon: 'trash' as const,
                    disabled: cacheStatus === 'clearing',
                    onSelect: () => void clearCache(execId),
                  },
                ]
              : []),
            {
              label: 'Run from the terminal',
              icon: 'terminal',
              onSelect: () => setCommandFor(execId),
            },
            {
              label: 'Download bundle',
              icon: 'download',
              href: bundleUrl(serverUrl, execId),
            },
          ]}
        />
      )}
      {commandFor && (
        <CommandDialog
          description="Runs the saved workflow with this run’s inputs, cost limit, cache and model."
          load={() => fetchRunCommand(serverUrl, commandFor)}
          onClose={() => setCommandFor(null)}
        />
      )}
    </div>
  )
}
