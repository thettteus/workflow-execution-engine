import type { ReactNode } from 'react'
import { views, type WorkspaceView } from '../core/views'

// Dock floats at the left of every view, or the bottom of a phone: the views first, then what works
// in all of them. Each icon grows under the pointer and names itself
// (REQ-UI-45).
export function Dock({
  view,
  onViewChange,
  onOpenPalette,
  onOpenSettings,
  onOpenHelp,
  theme,
  onToggleTheme,
  notificationsSlot,
}: {
  view: WorkspaceView
  onViewChange: (view: WorkspaceView) => void
  onOpenPalette: () => void
  onOpenSettings: () => void
  onOpenHelp: () => void
  theme: 'light' | 'dark'
  onToggleTheme: () => void
  notificationsSlot?: ReactNode
}) {
  return (
    <header className="dock">
      <nav aria-label="Workspace views" data-arrows="xy">
        {views.map(({ id, label, icon }, index) => (
          <button
            key={id}
            type="button"
            className="dock-item"
            aria-pressed={view === id}
            aria-label={label}
            aria-keyshortcuts={`Alt+${index + 1}`}
            onClick={() => onViewChange(id)}
          >
            <Icon d={icon} />
          </button>
        ))}
      </nav>
      <div role="group" aria-label="Workspace utilities" data-arrows="xy">
        <button
          type="button"
          className="dock-item"
          onClick={onOpenPalette}
          aria-label="Commands"
        >
          <Icon d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm3.3-1.2 3.2 3.2" />
        </button>
        <button
          type="button"
          className="dock-item"
          onClick={onOpenSettings}
          aria-label="Settings"
        >
          <Icon d="M2.5 5h6m3 0h2m-11 6h2m3 0h6M10 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM6 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" />
        </button>
        {notificationsSlot}
        <button
          type="button"
          className="dock-item dock-extra"
          onClick={onOpenHelp}
          aria-label="Help"
        >
          <Icon d="M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM8 7.25v4M8 4.75h.01" />
        </button>
        <button
          type="button"
          className="dock-item dock-extra"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
        >
          <Icon
            d={
              theme === 'dark'
                ? 'M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 1.75v1.5m0 9.5v1.5M1.75 8h1.5m9.5 0h1.5M3.58 3.58l1.06 1.06m6.72 6.72 1.06 1.06m0-8.84-1.06 1.06m-6.72 6.72-1.06 1.06'
                : 'M12.3 10.4A5.1 5.1 0 0 1 5.6 3.7a5.6 5.6 0 1 0 6.7 6.7Z'
            }
          />
        </button>
      </div>
    </header>
  )
}

/** Icon draws the outlined icons of the dock and the command palette. */
export function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
