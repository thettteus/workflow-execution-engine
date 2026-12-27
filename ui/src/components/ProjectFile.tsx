import { useEffect, useState } from 'react'

import { message } from '../assistantStore'
import { textArtifact, type Artifact } from '../core/artifact'
import { fetchProjectFile } from '../liveClient'
import { useLive } from '../liveStore'
import { ArtifactView } from './ArtifactView'
import { WorkspaceDialog } from './WorkspaceDialog'

/** A file of the project that the assistant names, as it is now. */
export function ProjectFile({
  name,
  libraryId,
  onClose,
}: {
  name: string
  libraryId?: string
  onClose: () => void
}) {
  const server = useLive((s) => s.serverUrl)
  const [file, setFile] = useState<Artifact>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    let live = true
    fetchProjectFile(server, name, libraryId).then(
      (text) => live && setFile(textArtifact(name, text)),
      (e) => live && setError(message(e)),
    )
    return () => {
      live = false
    }
  }, [server, name, libraryId])
  return (
    <WorkspaceDialog title={name} description="The file as it is now." onClose={onClose}>
      <div className="dialog-content">
        {error ? (
          <p role="alert">Could not open it: {error}</p>
        ) : file ? (
          <ArtifactView artifact={file} />
        ) : (
          <p role="status">Opening…</p>
        )}
      </div>
    </WorkspaceDialog>
  )
}
