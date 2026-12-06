import { useEffect, useState } from 'react'

import { bundleUrl } from '../liveClient'
import { useLive } from '../liveStore'

// RunControls is the durable control plane made visible (M2.2, REQ-CTRL-03): it
// acts on the execution the Run monitor is currently showing (live or loaded
// from History). While a run is in flight it offers Cancel and a live progress
// + liveness readout; once terminal it offers Resume (continue the same
// execution, reusing finished nodes), Re-run (a fresh execution reusing cache),
// Clear cache, and Export bundle. Every action goes through wee serve — nothing
// here re-derives engine state (PRIN-02).
export function RunControls() {
  const connected = useLive((s) => s.connected)
  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const serverUrl = useLive((s) => s.serverUrl)
  const lastEventAt = useLive((s) => s.lastEventAt)
  const cancel = useLive((s) => s.cancel)
  const retry = useLive((s) => s.retry)
  const reexecute = useLive((s) => s.reexecute)
  const clearNodeCache = useLive((s) => s.clearNodeCache)

  const [cacheAction, setCacheAction] = useState<{
    run: string
    state: 'clearing' | 'cleared'
  } | null>(null)
  const execId = live.executionId || audit?.executionId || null

  // Tick while running so the "idle Ns" liveness readout advances between
  // events; no timer once the run settles (a live tool, not a battery drain).
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!connected) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [connected])

  if (!execId) return null

  const cacheStatus = cacheAction?.run === execId ? cacheAction.state : null
  const idleMs = connected && lastEventAt ? now - lastEventAt : 0
  const terminal =
    !connected && live.state !== 'idle' && live.state !== 'running'
  const resumable =
    terminal && (live.state === 'failed' || live.state === 'cancelled')

  return (
    <div className="run-actions">
      <div
        className="action-cluster"
        role="group"
        aria-label="Execution controls"
      >
        {idleMs > 3000 && (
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
            Cancel
          </button>
        )}
        {resumable && (
          <button
            type="button"
            className="btn shrink-0"
            onClick={() => void retry()}
            title="Resume this execution: reuse finished nodes, re-run the rest (does not re-pay for completed work)"
          >
            Resume
          </button>
        )}
        {terminal && (
          <button
            type="button"
            className="btn shrink-0"
            onClick={() => void reexecute()}
            title="Re-run the frozen workflow as a new execution; unchanged nodes are served from cache"
          >
            Re-run
          </button>
        )}
      </div>
      <div
        className="action-cluster"
        role="group"
        aria-label="Run cache and download"
      >
        {terminal && (
          <button
            type="button"
            className="btn shrink-0"
            disabled={cacheStatus === 'clearing'}
            onClick={async () => {
              setCacheAction({ run: execId, state: 'clearing' })
              await clearNodeCache()
              const failed = Boolean(useLive.getState().error)
              setCacheAction((current) =>
                current?.run === execId
                  ? failed
                    ? null
                    : { run: execId, state: 'cleared' }
                  : current,
              )
            }}
            title="Clear this execution's cached nodes so the next run recomputes them"
          >
            {cacheStatus === 'clearing' ? 'Clearing cache…' : 'Clear run cache'}
          </button>
        )}
        {cacheStatus === 'cleared' && (
          <span className="action-success" role="status">
            Run cache cleared
          </span>
        )}
        <a
          className="btn shrink-0"
          href={bundleUrl(serverUrl, execId)}
          title="Download a portable bundle (snapshot + events + artifacts) for this execution"
          data-testid="export-bundle"
        >
          Download bundle
        </a>
      </div>
    </div>
  )
}
