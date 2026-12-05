import { useState, type ReactNode } from 'react'

interface TabItemProps {
  active: boolean
  maxWidthClassName?: string
  onSelect: () => void
  selectTitle: string
  leading: ReactNode
  label: string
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

  return (
    <div
      className={`flex h-8 ${maxWidthClassName} shrink-0 items-center gap-1.5 border px-2 text-xs ${
        active
          ? 'border-neutral-200 border-b-white bg-white text-neutral-900'
          : 'border-neutral-200 bg-neutral-50 text-neutral-600'
      }`}
    >
      {draft === null ? (
        <button
          type="button"
          className="flex min-w-0 items-center gap-1.5"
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
          className="btn flex h-6 w-6 items-center justify-center p-0"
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
        className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700"
        onClick={onClose}
        title={closeTitle}
        aria-label={closeAriaLabel}
      >
        ×
      </button>
    </div>
  )
}
