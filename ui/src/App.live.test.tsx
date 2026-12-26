import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import App from './App'
import { emptyLive, reduceAll, type LiveState, type WFEvent } from './core/live'
import { useLive } from './liveStore'
import { placeRun, useSessions } from './sessions'
import { useWorkspace } from './store'

const wf = `id: demo
version: 1.0.0
nodes:
  - id: a
    worker: wa@1.0.0
  - id: b
    tool:
      toolName: terminal
      input:
        command: echo
edges:
  - from: a
    to: b
budget:
  maxCostUsd: 1
  maxTokens: 100
  maxDurationMs: 1000
  maxRetriesPerNode: 0
`

const execId = 'demo-20260718T000000-aaaa'

function evt(partial: Partial<WFEvent> & Pick<WFEvent, 'type'>): WFEvent {
  return {
    executionId: execId,
    timestamp: '2026-07-18T00:00:00.000Z',
    prevHash: 'x',
    ...partial,
  }
}

// A full, realistic run: a (Worker, fresh) then b (Tool), exactly the event
// sequence core/engine emits (core/engine/node.go) — proves the reducer's
// output renders correctly end to end (transport is unit-tested separately in
// liveClient.test.ts; this closes the loop from event to pixel).
const fullRun: WFEvent[] = [
  evt({
    type: 'ExecutionStarted',
    payload: { workflow: 'demo', version: '1.0.0' },
  }),
  evt({ type: 'WorkerStarted', nodeId: 'a' }),
  evt({ type: 'CacheMiss', nodeId: 'a', payload: { key: 'k' } }),
  evt({
    type: 'ArtifactCreated',
    nodeId: 'a',
    payload: { hash: 'h1', type: 'json' },
  }),
  evt({
    type: 'WorkerFinished',
    nodeId: 'a',
    payload: { costUsd: 0.02, tokens: 10 },
  }),
  evt({ type: 'WorkerStarted', nodeId: 'b' }),
  evt({ type: 'ToolCalled', nodeId: 'b', payload: { tool: 'terminal' } }),
  evt({ type: 'ToolResult', nodeId: 'b', payload: { tool: 'terminal' } }),
  evt({
    type: 'ArtifactCreated',
    nodeId: 'b',
    payload: { hash: 'h2', type: 'test-result' },
  }),
  evt({
    type: 'WorkerFinished',
    nodeId: 'b',
    payload: { costUsd: 0, tokens: 0 },
  }),
  evt({ type: 'ExecutionFinished', payload: { state: 'succeeded' } }),
]

function resetWorkspace() {
  useWorkspace.setState({
    meta: {
      id: 'untitled',
      version: '0.1.0',
      budget: {
        maxCostUsd: 0,
        maxTokens: 0,
        maxDurationMs: 0,
        maxRetriesPerNode: 0,
      },
    },
    nodes: [],
    edges: [],
    selectedNodeId: null,
    fileName: null,
    error: null,
  })
}

function resetLive() {
  localStorage.clear()
  useSessions.setState({ byDocument: {}, page: undefined, pages: [] })
  useLive.getState().disconnect()
  useLive.setState({
    live: emptyLive(),
    tabs: [],
    activeTabId: null,
    audit: null,
    error: null,
  })
}

/** What Run does once the server has given the run its name. */
function start(live: LiveState, id = execId) {
  act(() => {
    useLive.setState({
      tabs: [
        {
          id,
          label: id,
          live,
          connected: false,
          error: null,
          stop: null,
          audit: null,
          lastEventAt: null,
        },
      ],
    })
    placeRun(id)
  })
}

const openActivity = () =>
  fireEvent.click(screen.getByRole('button', { name: /^Run activity/ }))

const update = (live: LiveState) =>
  act(() =>
    useLive.setState((s) => ({ live, tabs: s.tabs.map((t) => ({ ...t, live })) })),
  )

describe('live execution renders end to end', () => {
  beforeEach(() => {
    resetWorkspace()
    resetLive()
    useWorkspace.getState().importText(wf, 'yaml')
  })

  it('shows no live status while idle', () => {
    render(<App />)
    expect(screen.queryByText('running')).not.toBeInTheDocument()
    expect(screen.queryByText('done')).not.toBeInTheDocument()
  })

  it('says how a run goes on one line, and opens only when a person opens it', () => {
    render(<App />)
    const activity = screen.getByRole('button', { name: 'Run activity' })

    start(reduceAll(fullRun.slice(0, 2), ['a', 'b']))
    expect(activity).toHaveAttribute('aria-expanded', 'false')
    expect(activity).toHaveAccessibleName(/^Run activity: Running.* 0 of 2 steps$/)
    update(reduceAll(fullRun, ['a', 'b']))
    expect(activity).toHaveAccessibleName('Run activity: Succeeded in < 1s')
    expect(activity).toHaveAttribute('aria-expanded', 'false')

    // Opened, it stays on the tab the person reads, for the next run too.
    openActivity()
    fireEvent.click(screen.getByRole('button', { name: 'logs' }))
    start(reduceAll(fullRun.slice(0, 2), ['a', 'b']), 'another-run')
    expect(activity).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'logs' })).toHaveAttribute('aria-pressed', 'true')
  })

  // At b, after a has run, a person decides.
  const waiting = (checkpointId = 'cp1') =>
    reduceAll(
      [
        ...fullRun.slice(0, 6),
        ...(checkpointId === 'cp1'
          ? []
          : [
              evt({ type: 'ApprovalRequested', nodeId: 'b', payload: { checkpointId: 'cp1', mutation: { summary: 'run echo' } } }),
              evt({ type: 'ApprovalGranted', nodeId: 'b', payload: { checkpointId: 'cp1' } }),
            ]),
        evt({ type: 'ApprovalRequested', nodeId: 'b', payload: { checkpointId, mutation: { summary: `run ${checkpointId}` } } }),
        evt({ type: 'ExecutionFinished', payload: { state: 'paused' } }),
      ],
      ['a', 'b'],
    )
  const review = () => screen.queryByRole('region', { name: 'Review' })
  const settings = () => document.querySelector('.inspector-dock > aside')
  // The canvas library hides a step until it has measured it, which it cannot here.
  const card = () => document.querySelector('.step-card-review')!

  it('brings the review by itself, and gives the place back when it closes', async () => {
    render(<App />)
    act(() => useWorkspace.getState().selectNode('a'))
    start(waiting())
    expect(review()).toBeVisible()
    expect(settings()).not.toBeVisible()
    expect(useWorkspace.getState().selectedNodeId).toBe('a')
    expect(document.querySelector('.review-waits, .notification-toast')).toBeNull()
    expect(screen.getByRole('button', { name: /^Run activity: Paused at B 1 of 2/ })).toBeVisible()

    // Put aside, it waits on the card of its step.
    fireEvent.click(screen.getByRole('button', { name: 'Close review' }))
    expect(review()).toBeNull()
    expect(settings()).toBeVisible()
    await waitFor(() => expect(card()).toHaveFocus())
    fireEvent.click(card())
    expect(review()).toBeVisible()
    await waitFor(() => expect(review()).toHaveFocus())
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(review()).toBeNull()
  })

  it('never covers the settings the person is writing in, and says that it waits', async () => {
    render(<App />)
    act(() => useWorkspace.getState().selectNode('b'))
    act(() => settings()!.querySelector<HTMLElement>('input, textarea')!.focus())
    start(waiting())
    expect(review()).toBeNull()
    expect(settings()).toBeVisible()
    fireEvent.click(within(document.querySelector('.review-waits')!).getByRole('button', { name: 'Review' }))
    expect(review()).toBeVisible()
    expect(document.querySelector('.review-waits')).toBeNull()
    await waitFor(() => expect(review()).toHaveFocus())
  })

  it('says how a review was answered before the next one takes its place', async () => {
    render(<App />)
    start(waiting())
    expect(review()).toHaveTextContent('run cp1')
    update(waiting('cp2'))
    // A second click there must not answer the next one unread.
    expect(review()).toHaveTextContent('Approved')
    expect(review()).toHaveTextContent('run cp1')
    for (const button of within(review()!).getAllByRole('button', { name: /Approve|Reject|Request/ }))
      expect(button).toBeDisabled()
    await waitFor(() => expect(review()).toHaveTextContent('run cp2'))
    expect(review()).toHaveTextContent('Waiting for your review')
  })

  it('says the run is opening until its first event arrives', () => {
    render(<App />)
    openActivity()
    start(emptyLive(['a', 'b']))
    fireEvent.click(screen.getByRole('button', { name: 'timeline' }))
    expect(screen.getByText('Opening the run…')).toBeInTheDocument()

    update(reduceAll(fullRun.slice(0, 1), ['a', 'b']))
    expect(screen.queryByText('Opening the run…')).not.toBeInTheDocument()
  })

  it('labels model-backed and deterministic nodes on the canvas (REQ-UI-17)', () => {
    render(<App />)
    expect(screen.getByText('AI step')).toBeInTheDocument()
    const kinds = [...document.querySelectorAll('.step-card')].map((card) => [
      card.getAttribute('data-step'),
      card.querySelector('.step-icon')?.getAttribute('data-step'),
    ])
    expect(kinds.sort()).toEqual([
      ['ai', 'ai'],
      ['tool', 'tool'],
    ])
  })

  it('renders node status, running cost, and logs from a folded run', () => {
    render(<App />)

    start(reduceAll(fullRun, ['a', 'b']))
    openActivity()

    // Both nodes succeeded (neither was a cache hit) — WorkflowNode badges.
    expect(screen.getAllByText('done')).toHaveLength(2)
    expect(screen.getByTitle('10 tokens')).toHaveTextContent('$0.0200')
    expect(screen.queryByText(/\$0\.0000/)).not.toBeInTheDocument()

    // The running-cost ticker in the Timeline header.
    expect(screen.getByText('$0.0200')).toBeInTheDocument()
    expect(screen.getByLabelText('Run usage')).toHaveTextContent('Tokens10')
    // Logs tab shows the raw event stream (also the type-filter <select>'s own
    // options, hence getAllByText — the log row itself is a <span>).
    fireEvent.click(screen.getByRole('button', { name: 'logs' }))
    expect(
      screen
        .getAllByText('ExecutionFinished')
        .some((el) => el.tagName === 'SPAN'),
    ).toBe(true)
  })

  it('opens the selected step from run activity (REQ-UI-21)', () => {
    render(<App />)

    start(reduceAll(fullRun, ['a', 'b']))
    openActivity()

    expect(
      screen.getByText(/Select a step to see its output/),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^a, / }))
    expect(useWorkspace.getState().selectedNodeId).toBe('a')
  })

  it('marks a cache-hit node distinctly from a fresh success', () => {
    render(<App />)

    const events: WFEvent[] = [
      evt({
        type: 'ExecutionStarted',
        payload: { workflow: 'demo', version: '1.0.0' },
      }),
      evt({ type: 'WorkerStarted', nodeId: 'a' }),
      evt({
        type: 'CacheHit',
        nodeId: 'a',
        payload: { key: 'k', savedCostUsd: 0.05, savedTokens: 100 },
      }),
      evt({
        type: 'ArtifactCreated',
        nodeId: 'a',
        payload: { hash: 'h1', type: 'json' },
      }),
      evt({
        type: 'WorkerFinished',
        nodeId: 'a',
        payload: { costUsd: 0, tokens: 0 },
      }),
    ]
    start(reduceAll(events, ['a', 'b']))
    openActivity()

    expect(screen.getAllByText('cache hit')).not.toHaveLength(0)
    expect(screen.getByLabelText('Run usage')).toHaveTextContent('Saved$0.0500')
  })
})
