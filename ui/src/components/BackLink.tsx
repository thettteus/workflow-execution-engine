import { useEffect, useRef, type ReactNode } from 'react'

/** The way out of a detail, where focus lands on arrival. Esc does the same. */
export function BackLink({
  onBack,
  children,
}: {
  onBack: () => void
  children: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => button.current?.focus({ preventScroll: true }), [])
  return (
    <button
      ref={button}
      type="button"
      className="back-link"
      title="Back (Esc)"
      onClick={onBack}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M9.5 4 5.5 8l4 4" />
      </svg>
      {children}
    </button>
  )
}
