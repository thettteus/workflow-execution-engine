import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { useReturnFocus } from '../core/keyboard'

// Pinch-zoom arrives as ctrl+wheel (Safari: gesture events); inside a dialog it
// would zoom the page behind it.
const stopZoom = (e: Event) => {
  if (!(e instanceof WheelEvent) || e.ctrlKey) e.preventDefault()
}

export function WorkspaceDialog({
  title,
  description,
  onClose,
  children,
}: {
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useReturnFocus(true)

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

  // Closing by Esc, the button or the backdrop plays the way out first.
  function leave() {
    const dialog = ref.current
    if (!dialog?.animate || dialog.dataset.closing) return onClose()
    dialog.dataset.closing = 'true'
    void Promise.allSettled(
      dialog.getAnimations().map(({ finished }) => finished),
    ).then(onClose)
  }

  // Rendered on body, not where it is opened: a dialog opened from a canvas
  // step would otherwise pass its wheel and drag events to the canvas.
  return createPortal(
    <dialog
      ref={ref}
      // nokey: the canvas's delete and arrow keys ignore it.
      className="workspace-dialog nokey"
      aria-labelledby={id}
      aria-describedby={description ? `${id}-description` : undefined}
      onCancel={(event) => {
        event.preventDefault()
        leave()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) leave()
      }}
    >
      <div className="dialog-frame">
        <header className="dialog-heading">
          <div>
            <h2 id={id}>{title}</h2>
            {description && <p id={`${id}-description`}>{description}</p>}
          </div>
          <button
            type="button"
            className="dialog-close"
            aria-label="Close"
            title="Close (Esc)"
            onClick={leave}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </header>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}
