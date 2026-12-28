import type { ReactNode } from 'react'

import type { FileChange } from '../core/definitionChanges'
import { DiffFiles, type EditFile } from './DiffView'
import { WorkspaceDialog } from './WorkspaceDialog'

/** What is different, before a person decides what to do about it. */
export function ChangesDialog({
  title,
  description,
  files,
  onEdit,
  onClose,
  compare,
  children,
}: {
  title: string
  description: string
  files: FileChange[]
  /** Set while the change is not final, so a person can write in it. */
  onEdit?: EditFile
  onClose: () => void
  /** Chooses what it is compared with. */
  compare?: ReactNode
  /** What can be done next. */
  children?: ReactNode
}) {
  return (
    <WorkspaceDialog title={title} description={description} onClose={onClose}>
      <div className="dialog-content">
        {compare}
        <DiffFiles files={files} onEdit={onEdit} />
      </div>
      {children && <div className="dialog-footer">{children}</div>}
    </WorkspaceDialog>
  )
}
