import { useEffect, useRef, useState } from 'react'

import { CopyButton } from './CopyButton'
import { WorkspaceDialog } from './WorkspaceDialog'

/** CommandDialog shows the `wee` command equal to a run, ready to copy (REQ-UI-29). */
export function CommandDialog({
  description,
  load,
  onClose,
}: {
  description: string
  load: () => Promise<string>
  onClose: () => void
}) {
  // The settings it was opened with: a later render must not ask again.
  const first = useRef(load)
  const [result, setResult] = useState<{ command?: string; error?: string }>({})

  useEffect(() => {
    let active = true
    void first.current().then(
      (command) => active && setResult({ command }),
      (error: unknown) =>
        active &&
        setResult({
          error: error instanceof Error ? error.message : String(error),
        }),
    )
    return () => {
      active = false
    }
  }, [])

  const { command, error } = result
  return (
    <WorkspaceDialog
      title="Run from the terminal"
      description={description}
      onClose={onClose}
    >
      <div className="dialog-content command-dialog">
        {error ? (
          <div className="dialog-message dialog-error" role="alert">
            {error}
          </div>
        ) : command ? (
          <pre aria-label="Terminal command">{command}</pre>
        ) : (
          <p className="token-muted" role="status">
            Preparing the command…
          </p>
        )}
        <p className="token-muted">
          Use it on the computer where WEE is running.
        </p>
      </div>
      <div className="dialog-footer">
        {command && <CopyButton text={command} label="Copy command" primary />}
      </div>
    </WorkspaceDialog>
  )
}
