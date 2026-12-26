import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { emptyLive, reduceAll, type WFEvent } from '../core/live'
import type { Node } from '../core/model'
import { useWorkspace } from '../store'
import { usePointedStep } from '../watchedRun'
import { RunLog } from './RunLog'

const nodes = [
  { id: 'fetch', tool: { toolName: 'http' } },
  { id: 'review', worker: 'reviewer@1.0.0' },
] as Node[]

const event = (type: string, second: number, nodeId?: string, payload?: object) =>
  ({
    type,
    nodeId,
    payload,
    timestamp: new Date(second * 1000).toISOString(),
    executionId: 'x',
    prevHash: '',
  }) as WFEvent

// The steps run at the same time, so their events are mixed in the record.
const events = [
  event('ExecutionStarted', 0, undefined, { workflow: 'wf' }),
  event('WorkerStarted', 1, 'fetch'),
  event('WorkerStarted', 1, 'review'),
  event('ToolResult', 2, 'fetch', { durationMs: 1000 }),
  event('WorkerFinished', 3, 'fetch', { costUsd: 0 }),
  event('Failure', 4, 'review', { error: 'no key' }),
  event('ExecutionFinished', 5, undefined, { state: 'failed' }),
]
const live = reduceAll(events, ['fetch', 'review'])

const group = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) })
const types = () =>
  [...document.querySelectorAll('.event-row > span')].map((el) => el.textContent)

afterEach(() => {
  useWorkspace.setState({ selectedNodeId: null })
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

describe('RunLog', () => {
  it('puts the events of each step together, and opens the one that failed', () => {
    render(<RunLog live={live} nodes={nodes} />)
    expect(screen.getByText('7 events in 2 steps')).toBeInTheDocument()
    expect(within(group('Fetch')).getByText('3 events')).toBeInTheDocument()
    expect(group('Fetch')).toHaveTextContent('2s')
    expect(group('Fetch')).toHaveAttribute('aria-expanded', 'false')
    expect(group('Review')).toHaveTextContent('failed')
    expect(group('Review')).toHaveAttribute('aria-expanded', 'true')
    expect(types()).toEqual([
      'ExecutionStarted',
      'WorkerStarted',
      'Failure',
      'ExecutionFinished',
    ])
    fireEvent.click(group('Fetch'))
    expect(types()).toContain('ToolResult')
  })

  it('opens and folds every step at once', () => {
    render(<RunLog live={live} nodes={nodes} />)
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(types()).toHaveLength(7)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(types()).toEqual(['ExecutionStarted', 'ExecutionFinished'])
  })

  it('leaves only the steps with the chosen kind of event, open', () => {
    render(<RunLog live={live} nodes={nodes} />)
    fireEvent.change(screen.getByLabelText('filter by event type'), {
      target: { value: 'ToolResult' },
    })
    expect(screen.getByText('1 of 7 events in 1 step')).toBeInTheDocument()
    expect(types()).toEqual(['ToolResult'])
  })

  it('points at the card of a step, and a chosen card opens its group', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const { unmount } = render(<RunLog live={live} nodes={nodes} />)
    fireEvent.pointerEnter(group('Fetch').closest('li')!)
    expect(usePointedStep.getState()).toEqual({ id: 'fetch', bring: false })
    fireEvent.pointerLeave(group('Fetch').closest('li')!)
    expect(usePointedStep.getState().id).toBeNull()

    act(() => useWorkspace.setState({ selectedNodeId: 'fetch' }))
    expect(group('Fetch')).toHaveAttribute('aria-expanded', 'true')
    expect(scroll).toHaveBeenCalledTimes(1)

    fireEvent.click(group('Review'))
    fireEvent.click(group('Review'))
    expect(usePointedStep.getState()).toEqual({ id: 'review', bring: true })
    unmount()
    expect(usePointedStep.getState().id).toBeNull()
  })

  it('goes to the canvas from a page that does not show it', () => {
    const show = vi.fn()
    render(<RunLog live={live} nodes={nodes} onShowStep={show} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show Fetch on the canvas' }))
    expect(show).toHaveBeenCalledWith('fetch')
  })

  it('has nothing to open before the first step', () => {
    render(<RunLog live={emptyLive(['fetch'])} nodes={nodes} />)
    expect(screen.queryByRole('button', { name: 'Expand all' })).not.toBeInTheDocument()
  })
})
