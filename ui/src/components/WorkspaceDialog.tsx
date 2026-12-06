import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// Pinch-zoom arrives as ctrl+wheel (Safari: gesture events); inside a dialog it
// would zoom the page behind it.
const stopZoom = (e: Event) => {
  if (!(e instanceof WheelEvent) || e.ctrlKey) e.preventDefault()
}

export function WorkspaceDialog({
  title,
  description,
  onClose,
  compact = false,
  children,
}: {
  title: string
  description?: string
  onClose: () => void
  compact?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    dialog.addEventListener('wheel', stopZoom, { passive: false })
    dialog.addEventListener('gesturestart', stopZoom)
    return () => {
      dialog.removeEventListener('wheel', stopZoom)
      dialog.removeEventListener('gesturestart', stopZoom)
      dialog.close()
    }
  }, [])

  // Rendered on body, not where it is opened: a dialog opened from a canvas
  // step would otherwise pass its wheel and drag events to the canvas.
  return createPortal(
    <dialog
      ref={ref}
      // nokey: the canvas's delete and arrow keys ignore it.
      className={
        compact
          ? 'workspace-dialog nokey workspace-dialog-compact'
          : 'workspace-dialog nokey'
      }
      aria-labelledby={id}
      aria-describedby={description ? `${id}-description` : undefined}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="dialog-frame">
        <header className="dialog-heading">
          <div>
            <h2 id={id}>{title}</h2>
            {description && <p id={`${id}-description`}>{description}</p>}
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </header>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}
