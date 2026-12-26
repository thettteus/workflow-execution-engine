import { useEffect, useRef, useState, type ReactNode } from 'react'

interface TabItemProps {
  active: boolean
  maxWidthClassName?: string
  onSelect: () => void
  selectTitle: string
  leading: ReactNode
  label: string
  /** Follows the label and stays whole when the label is cut. */
  detail?: string
  /** What goes on in it, in marks with their words. */
  status?: ReactNode
  labelClassName?: string
  onClose: () => void
  closeTitle: string
  closeAriaLabel: string
  onRename?: (label: string) => void
}

// TabItem is the one pill shape shared by RunTabs (open executions) and
// WorkspaceTabs (open workflow documents) — the two are different concepts
// with different stores behind them, but render as tabs in the same bar
// (App.tsx/TabBar.tsx), so they share this markup instead of each keeping
// its own hand-copied version in sync.
export function TabItem({
  active,
  maxWidthClassName = 'max-w-56',
  onSelect,
  selectTitle,
  leading,
  label,
  detail,
  status,
  labelClassName = '',
  onClose,
  closeTitle,
  closeAriaLabel,
  onRename,
}: TabItemProps) {
  const [draft, setDraft] = useState<string | null>(null)
  function saveName() {
    if (draft?.trim()) onRename?.(draft)
    setDraft(null)
  }

  // The open tab is never out of sight, also when the bar gets narrow.
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!active) return
    const show = () =>
      root.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    show()
    window.addEventListener('resize', show)
    return () => window.removeEventListener('resize', show)
  }, [active])

  return (
    <div
      ref={root}
      className={`editor-tab ${maxWidthClassName}`}
      data-active={active}
    >
      {draft === null ? (
        <button
          type="button"
          className="editor-tab-select"
          aria-pressed={active}
          onClick={onSelect}
          title={selectTitle}
          onDoubleClick={onRename ? () => setDraft(label) : undefined}
          onKeyDown={(event) => {
            if (event.key === 'F2' && onRename) {
              event.preventDefault()
              setDraft(label)
            }
          }}
        >
          {leading}
          <span className={`truncate ${labelClassName}`}>{label}</span>
          {detail && <span className="whitespace-nowrap">· {detail}</span>}
          {status}
        </button>
      ) : (
        <input
          aria-label="Tab name"
          className="min-w-0 w-36 border border-neutral-300 px-1"
          value={draft}
          autoFocus
          onFocus={(event) => event.target.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={saveName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') saveName()
            if (event.key === 'Escape') setDraft(null)
          }}
        />
      )}
      {onRename && active && draft === null && (
        <button
          type="button"
          className="editor-tab-icon-button"
          onClick={() => setDraft(label)}
          aria-label="Rename tab"
          title="Rename tab (F2)"
        >
          <svg
            viewBox="0 0 16 16"
            className="h-3.5 w-3.5"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
          >
            <path d="m3 10-.5 3.5L6 13l7-7-3-3-7 7Zm5.5-5.5 3 3" />
          </svg>
        </button>
      )}
      <button
        type="button"
        className="editor-tab-icon-button"
        onClick={onClose}
        title={closeTitle}
        aria-label={closeAriaLabel}
      >
        <svg
          className="editor-tab-icon"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path d="m4.5 4.5 7 7m0-7-7 7" />
        </svg>
      </button>
    </div>
  )
}
