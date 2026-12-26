import { useMemo, useState } from 'react'

import { lineCount } from '../core/artifactPresentation'
import { diffIn, diffStat } from '../core/lineDiff'
import type { WFEvent } from '../core/live'
import { Code } from './Code'
import { CopyButton } from './CopyButton'
import { DiffStat, DiffView } from './DiffView'
import { Icon } from './Icon'

/** Events in the order they were recorded, one line each. Retries in a row are
 *  one line that says how many there were. */
export function EventList({ events }: { events: WFEvent[] }) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set())

  const rows: { at: number; event: WFEvent; times: number; payload: unknown }[] = []
  events.forEach((event, at) => {
    const last = rows.at(-1)
    if (event.type === 'Retry' && last?.event.type === 'Retry') {
      last.times++
      last.payload = events.slice(last.at, at + 1).map((e) => e.payload)
    } else rows.push({ at, event, times: 1, payload: event.payload })
  })

  function toggle(at: number) {
    setExpanded((s) => {
      const next = new Set(s)
      if (!next.delete(at)) next.add(at)
      return next
    })
  }

  return (
    <ul className="event-list">
      {rows.map(({ at, ...row }) => (
        <EventRow
          key={at}
          {...row}
          open={expanded.has(at)}
          onToggle={() => toggle(at)}
        />
      ))}
    </ul>
  )
}

/** One event: what happened, the start of what it carries, and how much more
 *  there is to open. */
function EventRow({
  event,
  times,
  payload,
  open,
  onToggle,
}: {
  event: WFEvent
  times: number
  payload: unknown
  open: boolean
  onToggle: () => void
}) {
  const folded = useMemo(() => {
    if (!payload) return undefined
    const text = JSON.stringify(payload, null, 2)
    const diff = diffIn(payload)
    return {
      text,
      diff,
      changes: diff ? diffStat(diff) : undefined,
      start: JSON.stringify(payload).slice(0, 300),
      // The diff is drawn on its own, so its text is not repeated here.
      rest: diff
        ? JSON.stringify(payload, (_, v) => (v === diff ? '(the changes above)' : v), 2)
        : text,
    }
    // Merged retries are a new list on every render, with the same content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event, times])

  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={folded ? open : undefined}
        className="event-row"
        disabled={!folded}
      >
        <i className="event-fold">{folded && <Icon name="chevron" />}</i>
        <time dateTime={event.timestamp}>
          {new Date(event.timestamp).toLocaleTimeString()}
        </time>
        <span>{event.type}</span>
        {times > 1 && <small>×{times}</small>}
        {event.type === 'ModelEscalated' && (
          <small className="text-[var(--color-warning)]">
            {escalationSummary(event.payload)}
          </small>
        )}
        {folded && (
          <>
            <code aria-hidden="true">{!open && folded.start}</code>
            {folded.changes ? (
              <DiffStat {...folded.changes} />
            ) : (
              <small>{lineCount(folded.text)}</small>
            )}
          </>
        )}
      </button>
      {open && folded && (
        <div className="event-payload">
          {folded.diff && <DiffView text={folded.diff} />}
          <div>
            <CopyButton text={folded.text} />
            <Code text={folded.rest} language="json" wrap />
          </div>
        </div>
      )}
    </li>
  )
}

// escalationSummary names both tiers of a ModelEscalated event, "from → to".
function escalationSummary(payload?: Record<string, unknown>): string {
  const model = (v: unknown) => (v as { model?: unknown } | undefined)?.model
  return `${String(model(payload?.from) ?? '?')} → ${String(model(payload?.to) ?? '?')}`
}
