import { useState } from 'react'

import { Icon } from './Icon'

export function CopyButton({
  text,
  label = 'Copy',
  primary,
  iconOnly,
}: {
  text: string
  label?: string
  primary?: boolean
  /** Where there is no room for the label; it stays as the button's name. */
  iconOnly?: boolean
}) {
  const [said, setSaid] = useState<'Copied' | 'Could not copy' | null>(null)

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setSaid('Copied')
    } catch {
      setSaid('Could not copy')
    }
    window.setTimeout(() => setSaid(null), 1500)
  }

  return (
    <button
      type="button"
      className={iconOnly ? 'icon-button' : primary ? 'btn btn-primary' : 'btn'}
      title={iconOnly ? (said ?? label) : undefined}
      onClick={() => void copy()}
    >
      <Icon
        name={said === 'Copied' ? 'check' : said ? 'close' : 'copy'}
      />
      <span className={iconOnly ? 'sr-only' : undefined} aria-live="polite">
        {said ?? label}
      </span>
    </button>
  )
}
