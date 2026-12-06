import { useEffect, useRef, useState } from 'react'

import { useWorkspace } from '../store'

// StepMenu holds a step's less frequent actions behind a ⋮ button, on the step
// itself and in its settings header (REQ-UI-37).
export function StepMenu({ stepId }: { stepId: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function close(e: MouseEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div
      ref={root}
      className="nodrag nopan step-menu"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false)
      }}
    >
      <button
        type="button"
        className="step-menu-button"
        aria-label={`Actions for step ${stepId}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="3.5" r="1.25" />
          <circle cx="8" cy="8" r="1.25" />
          <circle cx="8" cy="12.5" r="1.25" />
        </svg>
      </button>
      {open && (
        <div className="step-menu-list" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              useWorkspace.getState().removeNodes([stepId])
            }}
          >
            Delete step
          </button>
        </div>
      )}
    </div>
  )
}
