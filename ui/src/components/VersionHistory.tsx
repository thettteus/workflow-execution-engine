import { useEffect, useState } from 'react'

import type { LibraryVersion } from '../core/audit'
import { definitionChanges, type FileChange } from '../core/definitionChanges'
import type { Workflow } from '../core/model'
import {
  fetchLibraryVersion,
  fetchLibraryWorkflow,
  fetchWorkerVersions,
} from '../liveClient'
import { useLive } from '../liveStore'
import { dirOf } from '../workerModels'
import { restoreVersion } from '../workspacePersistence'
import { DiffFiles } from './DiffView'
import { message, when } from './eval/shared'
import { Icon } from './Icon'
import { WorkspaceDialog } from './WorkspaceDialog'

/** What a version is about, in a line. */
function about(versions: LibraryVersion[], at: number): string {
  const { ai, restored, hash } = versions[at]
  if (ai) return ai.request?.split('\n')[0] || 'Change by AI'
  if (restored) {
    const from = versions.findLastIndex((v) => v.hash === hash && !v.restored)
    if (from < 0) return 'Went back'
    const name = about(versions, from)
    return `Went back to ${name === 'Your edit' ? when(versions[from].savedAt) : `“${name}”`}`
  }
  return at === versions.length - 1 ? 'First version' : 'Your edit'
}

/** Every saved version of a workflow, newest first: what each one changed, what
 *  was asked for when AI made it, and the way back to it (REQ-UI-54). */
export function VersionHistory({
  libraryId,
  name,
  onlyAI = false,
  onClose,
}: {
  libraryId: string
  name: string
  /** Starts with the changes AI made. */
  onlyAI?: boolean
  onClose: () => void
}) {
  const server = useLive((s) => s.serverUrl)
  const [versions, setVersions] = useState<LibraryVersion[] | null>(null)
  const [dir, setDir] = useState('')
  const [chosen, setChosen] = useState(0)
  const [shown, setShown] = useState<{ at: number; files: FileChange[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState(onlyAI)
  const [read, setRead] = useState(0)
  const [going, setGoing] = useState(false)
  const [refused, setRefused] = useState<string>()

  useEffect(() => {
    let left = false
    fetchLibraryWorkflow(server, libraryId)
      .then(({ entry }) => {
        if (left) return
        setDir(dirOf(entry.path))
        setVersions((entry.versions ?? []).toReversed())
      })
      .catch((e: unknown) => !left && setError(message(e)))
    return () => {
      left = true
    }
  }, [server, libraryId, read])

  useEffect(() => {
    if (!versions?.[chosen]) return
    let left = false
    changesOf(server, libraryId, dir, versions[chosen], versions[chosen + 1])
      .then((files) => {
        if (left) return
        setShown({ at: chosen, files })
        setError(null)
      })
      .catch((e: unknown) => !left && setError(message(e)))
    return () => {
      left = true
    }
  }, [server, libraryId, dir, versions, chosen])

  const version = versions?.[chosen]
  const rows = versions?.flatMap((v, at) => (!filter || v.ai ? [at] : [])) ?? []

  async function goBack() {
    if (!version || !versions) return
    setGoing(true)
    setRefused(undefined)
    try {
      await restoreVersion(server, libraryId, version.hash, versions[0].hash)
      setChosen(0)
      setShown(null)
      setFilter(false)
    } catch (e) {
      setRefused(message(e))
    } finally {
      setGoing(false)
      setRead((n) => n + 1)
    }
  }

  return (
    <WorkspaceDialog
      title="Version history"
      description={`Every saved version of ${name}, and what each one changed.`}
      onClose={onClose}
    >
      <div className="dialog-content version-history">
        {versions && (
          <div>
            <div className="segmented" role="group" aria-label="Which versions" data-arrows="x">
              <button type="button" aria-pressed={!filter} onClick={() => setFilter(false)}>
                All
              </button>
              <button type="button" aria-pressed={filter} onClick={() => setFilter(true)}>
                By AI
              </button>
            </div>
            {rows.length === 0 && <p className="token-muted">AI changed nothing here yet.</p>}
            <ol className="rows" data-arrows="y" aria-label="Versions">
              {rows.map((at) => (
                <li key={at}>
                  <button
                    type="button"
                    aria-pressed={at === chosen}
                    onClick={() => setChosen(at)}
                    onFocus={() => setChosen(at)}
                  >
                    <strong>
                      {versions[at].ai && <Icon name="ai" />}
                      <span>{about(versions, at)}</span>
                    </strong>
                    <small>
                      {when(versions[at].savedAt)} <code>{versions[at].hash.slice(0, 7)}</code>
                      {at === 0 && <b>Current</b>}
                    </small>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div aria-live="polite">
          {version && versions && (
            <div className="version-about">
              {version.ai && (
                <div>
                  {version.ai.request && <p>{version.ai.request}</p>}
                  {version.ai.summary && <p className="token-muted">{version.ai.summary}</p>}
                  <small>
                    {['By AI', version.ai.model, version.ai.edited && 'corrected by you']
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </div>
              )}
              {version.hash !== versions[0].hash ? (
                <button
                  type="button"
                  className="btn"
                  disabled={going}
                  title="Makes it the current version. The one you have now stays in the list."
                  onClick={() => void goBack()}
                >
                  <Icon name="undo" />
                  {going ? 'Going back…' : 'Go back to this version'}
                </button>
              ) : (
                chosen > 0 && <small>The workflow is like this now.</small>
              )}
              {refused && (
                <p role="alert" className="dialog-error">
                  Nothing changed: {refused}
                </p>
              )}
            </div>
          )}
          {error ? (
            <p role="alert" className="dialog-error">
              This version could not be read: {error}
            </p>
          ) : !shown ? (
            <p className="token-muted">Loading…</p>
          ) : shown.files.length === 0 ? (
            <p className="token-muted">Nothing changed in this version.</p>
          ) : (
            <DiffFiles key={shown.at} files={shown.files} />
          )}
        </div>
      </div>
    </WorkspaceDialog>
  )
}

/** What a version changed, in the workflow and in the AI steps it uses. */
async function changesOf(
  server: string,
  id: string,
  dir: string,
  version: LibraryVersion,
  previous?: LibraryVersion,
) {
  const [now, before] = await Promise.all([
    fetchLibraryVersion(server, id, version.hash),
    previous && fetchLibraryVersion(server, id, previous.hash),
  ])
  const refs = (workflow?: Workflow) => [
    ...new Set(workflow?.nodes.flatMap((n) => n.worker ?? [])),
  ]
  // A step both use is the same: only the others can have changed.
  const own = refs(now).filter((ref) => !refs(before).includes(ref))
  const gone = refs(before).filter((ref) => !refs(now).includes(ref))
  const ids = new Set([...own, ...gone].map((ref) => ref.split('@')[0]))
  const workers = (
    await Promise.all([...ids].map((w) => fetchWorkerVersions(server, w, dir)))
  ).flat()
  const named = (list: string[]) =>
    workers.filter((w) => list.includes(`${w.id}@${w.version}`))
  return definitionChanges(
    { workflow: before, workers: named(gone) },
    { workflow: now, workers: named(own) },
  )
}
