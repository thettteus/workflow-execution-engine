import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAssistant } from '../assistantStore'
import type { Audit, NodeRecord } from '../core/audit'
import { emptyLive } from '../core/live'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { ArtifactViewer } from './ArtifactViewer'

const diff = `diff --git a/main.go b/main.go
--- a/main.go
+++ b/main.go
@@ -40,3 +40,4 @@
 func run() {
-	start()
+	start(ctx)
+	defer stop()
 }
`
const record = (hash: string, value: unknown): NodeRecord => ({
  state: 'succeeded',
  type: 'json',
  hash,
  content: btoa(JSON.stringify(value)),
})
const review = (hash: string) =>
  record(hash, {
    verdict: 'request-changes',
    score: 60,
    issues: [
      { severity: 'major', line: 42, message: 'stop() is not checked.' },
      { severity: 'nit', line: 900, message: 'Rename it.' },
    ],
  })

const original = useLive.getState()

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(liveClient, 'fetchApprovals').mockResolvedValue([
    { checkpointId: 'cp1', nodeId: 'write', status: 'pending', revise: 'fixer', roundsLeft: 2 },
  ])
  const node = { id: 'reviewer', worker: 'reviewer@1.0.0' }
  const meta = { ...useWorkspace.getState().meta, id: 'wf' }
  useWorkspace.setState({
    meta,
    nodes: [{ id: 'reviewer', position: { x: 0, y: 0 }, data: { node } }],
    documents: [{ id: 'd', libraryId: 'lib', label: 'wf', meta, nodes: [], edges: [], fileName: null, dirty: false }],
    activeDocumentId: 'd',
    fileName: null,
  })
  useLive.setState({
    audit: {
      executionId: 'e1',
      workflow: {
        id: 'wf',
        nodes: [],
        edges: [
          { from: 'fetch', to: 'reviewer' },
          { from: 'reviewer', to: 'write' },
        ],
      },
      nodes: { fetch: record('d1', { status: 200, body: diff }) },
    } as unknown as Audit,
    live: {
      ...emptyLive(),
      executionId: 'e1',
      workflow: 'wf',
      state: 'paused',
      events: [
        {
          type: 'ApprovalRequested',
          timestamp: '2026-12-05T10:00:00Z',
          executionId: 'e1',
          nodeId: 'write',
          prevHash: '',
          payload: { checkpointId: 'cp1', mutation: { summary: 'write main.go' }, input: {} },
        },
      ],
    },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  useLive.setState(original, true)
  useWorkspace.setState({ documents: [], activeDocumentId: null, nodes: [] })
})

describe('Findings', () => {
  it('shows the code a finding names, and leaves out what it cannot tell', () => {
    render(<ArtifactViewer record={review('h1')} step="reviewer" />)
    const [major, nit] = screen.getAllByRole('listitem')
    expect(within(major).getByText('main.go:42')).toBeInTheDocument()
    expect(major.querySelector('[data-named="true"]')).toHaveTextContent('defer stop()')
    expect(within(nit).getByText('line 900')).toBeInTheDocument()
    expect(nit.querySelector('pre')).toBeNull()
  })

  it('collects findings in one request for the step that can fix them', async () => {
    const onLeave = vi.fn()
    render(<ArtifactViewer record={review('h2')} step="reviewer" onLeave={onLeave} />)
    const [ask, other] = await screen.findAllByRole('button', { name: 'Ask for a fix' })
    fireEvent.click(ask)
    fireEvent.click(other)
    expect(screen.getByRole('status')).toHaveTextContent('2 findings are in your request to Fixer')
    fireEvent.click(screen.getAllByRole('button', { name: 'In your request' })[1])
    expect(screen.getByRole('status')).toHaveTextContent('1 finding is in your request')

    fireEvent.click(screen.getByRole('button', { name: 'Open the request' }))
    expect(onLeave).toHaveBeenCalled()
    expect(useWorkspace.getState().selectedNodeId).toBeNull()
  })

  it('dismisses one, counts the rest, and helps the reviewer learn from it', () => {
    const view = render(<ArtifactViewer record={review('h3')} step="reviewer" />)
    expect(screen.getByText('2 findings')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[1])
    expect(screen.getByText('1 finding · 1 dismissed')).toBeInTheDocument()

    // The same output, opened again.
    view.unmount()
    render(<ArtifactViewer record={review('h3')} step="reviewer" />)
    fireEvent.click(screen.getByRole('button', { name: 'Improve Reviewer' }))
    const { conversations, asked } = useAssistant.getState()
    expect(asked).toBeGreaterThan(0)
    expect(conversations.at(-1)).toMatchObject({ libraryId: 'lib', step: 'reviewer' })
    expect(conversations.at(-1)!.text).toContain('nit, line 900: Rename it.')

    fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
    expect(screen.getByText('2 findings')).toBeInTheDocument()
  })

  it('only offers a copy where the run is not on screen', async () => {
    render(<ArtifactViewer record={review('h4')} />)
    expect(screen.getAllByRole('button', { name: 'Copy' })).toHaveLength(3)
    await waitFor(() => expect(liveClient.fetchApprovals).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ask for a fix' })).not.toBeInTheDocument()
  })
})
