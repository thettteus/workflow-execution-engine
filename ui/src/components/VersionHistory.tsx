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
import { DiffFiles } from './DiffView'
import { message, when } from './eval/shared'
import { WorkspaceDialog } from './WorkspaceDialog'

/** Every saved version of a workflow, newest first, with what each changed. */
export function VersionHistory({
  libraryId,
  name,
  onClose,
}: {
  libraryId: string
  name: string
  onClose: () => void
}) {
  const server = useLive((s) => s.serverUrl)
  const [versions, setVersions] = useState<LibraryVersion[] | null>(null)
  const [dir, setDir] = useState('')
  const [chosen, setChosen] = useState(0)
  const [shown, setShown] = useState<{ at: number; files: FileChange[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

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
  }, [server, libraryId])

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

  return (
    <WorkspaceDialog
      title="Version history"
      description={`Every saved version of ${name}, and what each one changed.`}
      onClose={onClose}
    >
      <div className="dialog-content version-history">
        {versions && (
          <ol className="rows" data-arrows="y" aria-label="Versions">
            {versions.map((version, at) => (
              <li key={at}>
                <button
                  type="button"
                  aria-pressed={at === chosen}
                  onClick={() => setChosen(at)}
                  onFocus={() => setChosen(at)}
                >
                  <strong>{when(version.savedAt)}</strong>
                  <small>
                    <code>{version.hash.slice(0, 7)}</code> {version.version}
                    {at === 0 && <b>Current</b>}
                  </small>
                </button>
              </li>
            ))}
          </ol>
        )}
        <div aria-live="polite">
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
