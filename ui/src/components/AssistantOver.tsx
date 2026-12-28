import type { ReactNode } from 'react'

import { Icon } from './Icon'

/** What opens over the conversation, with the way back to it. */
export function AssistantOver({
  label,
  title,
  count,
  action,
  onClose,
  children,
}: {
  label: string
  title: string
  count?: ReactNode
  action?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  return (
    <section className="assistant-over" aria-label={label}>
      <header>
        <button
          type="button"
          className="toolbar-icon-button"
          aria-label="Back to the conversation"
          title="Back to the conversation (Esc)"
          onClick={onClose}
        >
          <Icon name="chevron" />
        </button>
        <h3>{title}</h3>
        {count && <small>{count}</small>}
        {action}
      </header>
      {children}
    </section>
  )
}
