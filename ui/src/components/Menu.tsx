import { useEffect, useRef, useState } from 'react'
import { useEscape } from '../core/keyboard'
import { Icon, type IconName } from './Icon'

export interface MenuItem {
  label: string
  /** Said under it, in small print. */
  detail?: string
  icon?: IconName
  danger?: boolean
  disabled?: boolean
  onSelect?: () => void
  /** A download or page instead of an action. */
  href?: string
}

/** Menu holds less frequent actions behind a ⋮ button, or another icon. */
export function Menu({
  label,
  icon,
  items,
}: {
  label: string
  icon?: IconName
  items: MenuItem[]
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEscape(open, () => {
    setOpen(false)
    button.current?.focus()
  })

  useEffect(() => {
    if (!open) return
    root.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
      ?.focus()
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
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        className="step-menu-button"
        aria-label={label}
        title={icon && label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {icon ? (
          <Icon name={icon} />
        ) : (
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="3.5" r="1.25" />
            <circle cx="8" cy="8" r="1.25" />
            <circle cx="8" cy="12.5" r="1.25" />
          </svg>
        )}
      </button>
      {open && (
        <div className="step-menu-list" role="menu" data-arrows="y">
          {items.map((item, i) => {
            const says = (
              <>
                {item.icon ? <Icon name={item.icon} /> : <i className="icon" />}
                <span>
                  {item.label}
                  {item.detail && <small>{item.detail}</small>}
                </span>
              </>
            )
            return item.href ? (
              <a
                key={i}
                role="menuitem"
                href={item.href}
                onClick={() => setOpen(false)}
              >
                {says}
              </a>
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                data-danger={item.danger}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false)
                  item.onSelect?.()
                }}
              >
                {says}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
