import type { ReactNode } from 'react'

import { focusOnOpen } from '../core/keyboard'
import { WorkspaceDialog } from './WorkspaceDialog'

/** ConfirmDialog asks before something that cannot be undone. It opens on
 *  Cancel, so Enter alone never destroys anything. With `lossless` nothing is
 *  lost, so the action is not red. */
export function ConfirmDialog({
  title,
  action,
  onConfirm,
  onClose,
  lossless = false,
  children,
}: {
  title: string
  action: string
  onConfirm: () => void
  onClose: () => void
  lossless?: boolean
  children: ReactNode
}) {
  return (
    <WorkspaceDialog title={title} onClose={onClose}>
      <p className="dialog-content confirm-dialog">{children}</p>
      <div className="dialog-footer">
        <button
          type="button"
          className="btn"
          ref={focusOnOpen}
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          className={`btn ${lossless ? 'btn-primary' : 'btn-danger'}`}
          onClick={() => {
            onClose()
            onConfirm()
          }}
        >
          {action}
        </button>
      </div>
    </WorkspaceDialog>
  )
}
