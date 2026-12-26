import { useEffect, useRef } from 'react'

import { duration } from '../core/chartData'
import { workflowLabel } from '../core/labels'
import type { LiveState, WFEvent } from '../core/live'
import type { Node } from '../core/model'
import { runSteps } from '../core/runSteps'
import { signal } from '../core/status'
import { stepLook } from '../core/steps'
import { useKept } from '../kept'
import { useWorkspace } from '../store'
import { usePointedStep } from '../watchedRun'
import { EventList } from './EventList'
import { Icon } from './Icon'
import { RunMark } from './RunMark'
import { StepIcon } from './StepIcon'

const point = (id: string | null, bring = false) =>
  usePointedStep.setState({ id, bring })

/** A run's log, one group for each step, as the canvas draws them: the same
 *  name and icon. Pointing at a group outlines its card, and choosing a card
 *  opens its group. */
export function RunLog({
  live,
  nodes,
  onShowStep,
}: {
  live: LiveState
  nodes: Node[]
  /** Set when the canvas is not beside the log. */
  onShowStep?: (id: string) => void
}) {
  const run = live.executionId
  const [type, setType] = useKept(`log filter ${run}`, '')
  // What a person opened or folded. Otherwise a failed step starts open, and
  // so does everything a filter leaves.
  const [toggled, setToggled] = useKept<Record<string, boolean>>(`log ${run}`, {})
  const root = useRef<HTMLUListElement>(null)

  useEffect(
    () =>
      useWorkspace.subscribe(({ selectedNodeId: id }, before) => {
        if (!id || id === before.selectedNodeId) return
        setToggled((t) => ({ ...t, [id]: true }))
        root.current
          ?.querySelector(`[data-group="${CSS.escape(id)}"]`)
          ?.scrollIntoView({ block: 'nearest' })
      }),
    [setToggled],
  )
  useEffect(() => () => point(null), [])

  const { events } = live
  const ended = Date.parse(events.at(-1)?.timestamp ?? '')
  const steps = new Map(
    runSteps(live, nodes, ended).steps.map((step) => [step.id, step]),
  )
  const shown = type ? events.filter((e) => e.type === type) : events
  // In the order they started. Events of the run itself stay where they are.
  const groups: { step?: string; events: WFEvent[] }[] = []
  for (const event of shown) {
    const step = event.nodeId
    const group = step
      ? groups.find((g) => g.step === step)
      : groups.at(-1)?.step === undefined && groups.at(-1)
    if (group) group.events.push(event)
    else groups.push({ step, events: [event] })
  }
  const isOpen = (id: string) =>
    toggled[id] ?? (type !== '' || steps.get(id)?.status === 'failed')
  const ids = groups.flatMap((g) => g.step ?? [])
  const allOpen = ids.every(isOpen)

  return (
    <div>
      <div className="activity-toolbar">
        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value)
            setToggled({})
          }}
          aria-label="filter by event type"
          className="workspace-input"
        >
          <option value="">All events</option>
          {[...new Set(events.map((e) => e.type))].sort().map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <span className="token-muted">
          {type ? `${shown.length} of ${events.length}` : events.length} events
          in {ids.length} {ids.length === 1 ? 'step' : 'steps'}
        </span>
        {ids.length > 0 && (
          <button
            type="button"
            className="btn"
            onClick={() =>
              setToggled(Object.fromEntries(ids.map((id) => [id, !allOpen])))
            }
          >
            <Icon name={allOpen ? 'fold' : 'unfold'} />
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      <ul ref={root} className="rows run-log">
        {groups.map(({ step: id, events: own }, i) => {
          if (!id)
            return (
              <li key={i}>
                <EventList events={own} />
              </li>
            )
          const step = steps.get(id)
          const node = nodes.find((n) => n.id === id)
          const open = isOpen(id)
          return (
            <li
              key={id}
              data-group={id}
              onPointerEnter={() => point(id)}
              onPointerLeave={() => point(null)}
              onFocus={() => point(id)}
              onBlur={() => point(null)}
            >
              <div className="log-group">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => {
                    setToggled({ ...toggled, [id]: !open })
                    point(id, !open)
                  }}
                >
                  <i className="event-fold">
                    <Icon name="chevron" />
                  </i>
                  {step && <RunMark state={step.status} />}
                  {node && <StepIcon name={stepLook(node).icon} />}
                  <strong>{workflowLabel(id)}</strong>
                  <small>
                    {own.length} {own.length === 1 ? 'event' : 'events'}
                  </small>
                  <span data-status={step?.status}>
                    {step?.status === 'succeeded' && step.ms !== undefined
                      ? duration(step.ms)
                      : step && signal(step.status).label}
                  </span>
                </button>
                {onShowStep && node && (
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Show ${workflowLabel(id)} on the canvas`}
                    title="Show on the canvas"
                    onClick={() => onShowStep(id)}
                  >
                    <Icon name="open" />
                  </button>
                )}
              </div>
              {open && <EventList events={own} />}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
