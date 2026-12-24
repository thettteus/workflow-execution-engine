import { useState } from 'react'

export function CopyButton({
  text,
  label = 'Copy',
  primary,
}: {
  text: string
  label?: string
  primary?: boolean
}) {
  const [said, setSaid] = useState<string | null>(null)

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
      className={primary ? 'btn btn-primary' : 'btn'}
      onClick={() => void copy()}
    >
      <span aria-live="polite">{said ?? label}</span>
    </button>
  )
}
