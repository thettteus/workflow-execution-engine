import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Audit } from './core/audit'
import type { WFEvent } from './core/live'
import * as client from './liveClient'
import { useLive } from './liveStore'
import {
  closePage,
  connectSessions,
  editSession,
  openRun,
  placeRun,
  replaceRun,
  sessionOf,
  showPage,
  useSessions,
  workflowOf,
} from './sessions'
import { useWorkspace } from './store'

vi.mock('./liveClient', async (actual) => ({
  ...(await actual<typeof client>()),
  fetchAudit: vi.fn(),
  startRun: vi.fn(),
  watchExecution: vi.fn(),
}))

const server = 'http://s'
const event = (executionId: string, type: string, payload: object = {}) =>
  ({ type, executionId, timestamp: '2026-01-01T00:00:00Z', prevHash: '', payload }) as WFEvent

/** Runs the server knows, by id: "alpha-1" is a run of the workflow alpha. */
function auditOf(id: string, state = 'succeeded') {
  const workflow = id.split('-')[0]
  return {
    executionId: id,
    workflow: { id: workflow, version: '1.0.0', nodes: [{ id: 'step' }], edges: [], budget: {} },
    events: [
      event(id, 'ExecutionStarted', { workflow }),
      ...(state === 'running' ? [] : [event(id, 'ExecutionFinished', { state })]),
    ],
    nodes: {},
  } as unknown as Audit
}
const states: Record<string, string> = {}
const streams = new Map<string, (event: WFEvent) => void>()
const stopped: string[] = []

const document = (id: string) => ({
  id: `doc-${id}`,
  label: id,
  meta: { id, version: '1.0.0', budget: {} },
  nodes: [{ id: 'step', position: { x: 0, y: 0 }, data: { node: { id: 'step' } } }],
  edges: [],
  fileName: `${id}.yaml`,
  dirty: false,
})

let disconnect = () => {}
const connect = () => {
  disconnect()
  disconnect = connectSessions(server)
}
const go = (id: string) => useWorkspace.getState().switchDocument(`doc-${id}`)
const onScreen = () => useLive.getState().activeTabId
const open = () => useLive.getState().tabs.map((t) => t.id)

beforeEach(() => {
  vi.mocked(client.fetchAudit).mockImplementation(async (_server, id) => {
    if (states[id] === 'gone') throw new Error('no such run')
    return auditOf(id, states[id])
  })
  vi.mocked(client.watchExecution).mockImplementation((id, { onEvent }) => {
    streams.set(id, onEvent)
    return () => stopped.push(id)
  })
  useWorkspace.setState({ documents: [document('alpha'), document('beta')] as never, activeDocumentId: null })
  go('alpha')
  connect()
})

afterEach(() => {
  disconnect()
  localStorage.clear()
  stopped.length = 0
  for (const id of Object.keys(states)) delete states[id]
  useSessions.setState({ byDocument: {}, page: undefined, pages: [] })
  useLive.setState(useLive.getInitialState(), true)
  useWorkspace.setState(useWorkspace.getInitialState(), true)
})

describe('sessions', () => {
  it('gives each workflow its own run, panel and step', async () => {
    await openRun('alpha-1')
    editSession({ open: true, view: 'logs' })
    useWorkspace.getState().selectNode('step')
    expect(onScreen()).toBe('alpha-1')

    go('beta')
    expect(onScreen()).toBeNull()
    expect(sessionOf()).toMatchObject({ open: false, view: 'timeline' })
    expect(useWorkspace.getState().selectedNodeId).toBeNull()
    await openRun('beta-1')
    expect(onScreen()).toBe('beta-1')

    go('alpha')
    expect(onScreen()).toBe('alpha-1')
    expect(sessionOf()).toMatchObject({ open: true, view: 'logs' })
    expect(useWorkspace.getState().selectedNodeId).toBe('step')
  })

  it('keeps a run where it was started, wherever the person went meanwhile', async () => {
    vi.mocked(client.startRun).mockImplementation(async () => {
      go('beta')
      return 'alpha-2'
    })
    const id = await useLive.getState().run('alpha.yaml', ['step'])
    placeRun(id!, 'doc-alpha')
    expect(onScreen()).toBeNull()
    expect(sessionOf('doc-alpha')).toMatchObject({ run: 'alpha-2', open: false })

    // It stops for a review while beta is on screen, and moves no panel.
    streams.get('alpha-2')!(event('alpha-2', 'ExecutionStarted', { workflow: 'alpha' }))
    streams.get('alpha-2')!(event('alpha-2', 'ExecutionFinished', { state: 'paused' }))
    expect(sessionOf()).toMatchObject({ open: false })
    go('alpha')
    expect(sessionOf()).toMatchObject({ open: false, maximized: false })
    expect(useLive.getState().live.state).toBe('paused')
  })

  it('knows which workflow has a run in its panel', async () => {
    await openRun('alpha-1')
    go('beta')
    await openRun('gamma-1')
    expect(workflowOf('alpha-1')).toBe('doc-alpha')
    expect(workflowOf('gamma-1')).toBeUndefined()
  })

  it('opens a run of another workflow on a page, and goes back to the one before', async () => {
    await openRun('alpha-1')
    await openRun('gamma-1')
    expect(useSessions.getState()).toMatchObject({ page: 'gamma-1', pages: ['gamma-1'] })
    expect(sessionOf().run).toBe('alpha-1')
    expect(onScreen()).toBe('gamma-1')
    go('beta')
    expect(useSessions.getState().page).toBeUndefined()
    expect(onScreen()).toBeNull()

    // Any run can have a page, and closing it keeps the one in the panel.
    go('alpha')
    showPage('alpha-1')
    closePage('alpha-1')
    expect(onScreen()).toBe('alpha-1')
    closePage('gamma-1')
    expect(open()).toEqual(['alpha-1'])
  })

  it('puts a run started again in the place of the one it repeats', async () => {
    await openRun('alpha-1')
    replaceRun('alpha-1', 'alpha-2')
    expect(sessionOf().run).toBe('alpha-2')
    expect(open()).not.toContain('alpha-1')
  })

  it('stops following the run of a workflow that was closed', async () => {
    states['alpha-1'] = 'running'
    await openRun('alpha-1')
    expect(client.watchExecution).toHaveBeenCalledWith('alpha-1', expect.anything(), expect.anything())
    useWorkspace.getState().closeDocument('doc-alpha')
    expect(stopped).toContain('alpha-1')
    expect(useSessions.getState().byDocument).not.toHaveProperty('doc-alpha')
    expect(onScreen()).toBeNull()
  })

  it('comes back after a reload, and goes on following a run', async () => {
    states['alpha-1'] = 'running'
    await openRun('alpha-1')
    editSession({ open: true, view: 'logs', viewport: { x: 1, y: 2, zoom: 0.5 } })
    go('beta')
    states['beta-1'] = 'gone'
    editSession({ run: 'beta-1' })
    go('alpha')

    disconnect()
    useLive.setState(useLive.getInitialState(), true)
    vi.mocked(client.watchExecution).mockClear()
    connect()
    await vi.waitFor(() => expect(onScreen()).toBe('alpha-1'))
    await vi.waitFor(() => expect(useLive.getState().live.executionId).toBe('alpha-1'))
    expect(client.watchExecution).toHaveBeenCalledTimes(1)
    expect(sessionOf()).toMatchObject({ open: true, view: 'logs', viewport: { zoom: 0.5 } })
    // A run the server no longer has leaves its panel empty.
    await vi.waitFor(() => expect(sessionOf('doc-beta').run).toBeUndefined())
  })
})
