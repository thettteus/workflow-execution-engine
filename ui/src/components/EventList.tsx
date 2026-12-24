import { useMemo, useState } from 'react'

import type { WFEvent } from '../core/live'

// EventList is the shared event-log view (REQ-UI-03 events, M1.13's event log
// task): filterable by node id and event type, raw payload expandable per row.
// Used both scoped to one node (Inspector, fixedNodeId set — no filter chrome,
// there is nothing to filter) and globally (Timeline's Logs tab, both filters
// shown).
export function EventList({
  events,
  nodeOptions,
  fixedNodeId,
}: {
  events: WFEvent[]
  nodeOptions?: string[]
  fixedNodeId?: string
}) {
  const [nodeFilter, setNodeFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [expanded, setExpanded] = useState<Set<number>>(new Set())

  const activeNodeFilter = fixedNodeId ?? nodeFilter
  const types = useMemo(
    () => Array.from(new Set(events.map((e) => e.type))).sort(),
    [events],
  )

  const rows = events
    .map((e, i) => ({ e, i }))
    .filter(
      ({ e }) =>
        (!activeNodeFilter || e.nodeId === activeNodeFilter) &&
        (!typeFilter || e.type === typeFilter),
    )

  function toggle(i: number) {
    setExpanded((s) => {
      const next = new Set(s)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })
  }

  return (
    <div>
      {!fixedNodeId && (
        <div className="activity-toolbar">
          {nodeOptions && nodeOptions.length > 0 && (
            <select
              value={nodeFilter}
              onChange={(e) => setNodeFilter(e.target.value)}
              aria-label="filter by node"
              className="workspace-input"
            >
              <option value="">All steps</option>
              {nodeOptions.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          )}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="filter by event type"
            className="workspace-input"
          >
            <option value="">All events</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <span className="token-muted">
            {rows.length} of {events.length} events
          </span>
        </div>
      )}
      <ul className="rows event-list">
        {rows.map(({ e, i }) => (
          <li key={i}>
            <button
              type="button"
              onClick={() => toggle(i)}
              aria-expanded={expanded.has(i)}
              className="event-row"
              disabled={!e.payload}
            >
              <time dateTime={e.timestamp}>
                {new Date(e.timestamp).toLocaleTimeString()}
              </time>
              <span>{e.type}</span>
              {e.nodeId && <small>{e.nodeId}</small>}
              {e.type === 'ModelEscalated' && (
                <small className="text-[var(--color-warning)]">
                  {escalationSummary(e.payload)}
                </small>
              )}
            </button>
            {expanded.has(i) && e.payload && (
              <pre className="max-h-48">
                {JSON.stringify(e.payload, null, 2)}
              </pre>
            )}
          </li>
        ))}
        {rows.length === 0 && (
          <li className="event-none">
            {events.length > 0
              ? 'No events match these filters.'
              : 'No events recorded yet.'}
          </li>
        )}
      </ul>
    </div>
  )
}

// escalationSummary names both tiers of a ModelEscalated event, "from → to".
function escalationSummary(payload?: Record<string, unknown>): string {
  const model = (v: unknown) => (v as { model?: unknown } | undefined)?.model
  return `${String(model(payload?.from) ?? '?')} → ${String(model(payload?.to) ?? '?')}`
}
