import { useEffect, useId, useRef, useState } from 'react'

import type { Extra } from '../assistantStore'
import { useEscape } from '../core/keyboard'
import { aboutTokens } from '../core/tokens'
import { Switch } from './fields'
import { Icon } from './Icon'

/** What goes with the next request besides the message, behind one button so the
 *  message keeps the box (REQ-AUTHOR-14). The button always says when the model
 *  may read the project: that sends more than what is on screen. */
export function AssistantSends({
  extras,
  without,
  onLeave,
  look,
}: {
  /** Each part with its name, its size in characters and what it is. */
  extras: [Extra, string, number, string?][]
  without: Extra[]
  onLeave: (without: Extra[]) => void
  /** Unset until the project's settings are known. */
  look?: { on: boolean; model: string; local: boolean; error?: string; allow: (yes: boolean) => void }
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEscape(open, () => {
    setOpen(false)
    button.current?.focus()
  })
  useEffect(() => {
    if (!open) return
    function close(e: MouseEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  if (!look && extras.length === 0) return null
  const sends = extras
    .filter(([name]) => !without.includes(name))
    .reduce((sum, [, , size]) => sum + size, 0)
  return (
    <div
      ref={root}
      className="assistant-sends"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        title={`What goes with the message: the workflow${sends > 0 ? ` and ${aboutTokens(sends)} more` : ''}`}
        onClick={() => setOpen(!open)}
      >
        <Icon name={look?.on ? 'view' : 'list'} />
        {look?.on ? 'Context + project' : 'Context'}
      </button>
      {open && (
        <div id={id} role="group" aria-label="Also sent with the request">
          <p>
            Sent with your message
            <small>The workflow{sends > 0 && ` and ${aboutTokens(sends)}`}</small>
          </p>
          {extras.map(([name, label, size, about]) => {
            const left = without.includes(name)
            return (
              <button
                key={name}
                type="button"
                aria-pressed={!left}
                aria-label={label}
                title={[about ?? label, aboutTokens(size)].join('\n')}
                onClick={() =>
                  onLeave(left ? without.filter((w) => w !== name) : [...without, name])
                }
              >
                <i>{!left && <Icon name="check" />}</i>
                <span>{label}</span>
                <small>{left ? 'left out' : aboutTokens(size)}</small>
              </button>
            )
          })}
          {look && (
            <div className="assistant-look">
              <label htmlFor={`${id}-look`}>Can look at the project</label>
              <Switch
                id={`${id}-look`}
                aria-describedby={`${id}-about`}
                checked={look.on}
                onChange={look.allow}
              />
              <small id={`${id}-about`}>
                {look.local
                  ? `It reads files, changes and past runs. They stay on this computer, with ${look.model}.`
                  : `It reads files, changes and past runs, and sends what it opens to ${look.model}.`}
              </small>
              {look.error && <small role="alert">Not saved: {look.error}</small>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
