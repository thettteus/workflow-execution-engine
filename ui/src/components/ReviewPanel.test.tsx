import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Audit } from '../core/audit'
import { emptyLive, type WFEvent } from '../core/live'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { DecisionHistory, ReviewPanel } from './ReviewPanel'
import { Timeline } from './Timeline'

const original = {
  approve: useLive.getState().approve,
  reject: useLive.getState().reject,
  requestChanges: useLive.getState().requestChanges,
}

afterEach(() => {
  vi.restoreAllMocks()
  useLive.setState({
    live: emptyLive(),
    audit: null,
    connected: false,
    ...original,
  })
})

const requested: WFEvent = {
  type: 'ApprovalRequested',
  timestamp: '2026-12-05T10:00:00Z',
  executionId: 'e1',
  nodeId: 'apply-fix',
  prevHash: 'x',
  payload: {
    checkpointId: 'cp1',
    mutation: {
      operation: 'filesystem.write',
      summary: 'write 12 bytes to main.go',
      paths: ['main.go'],
      diff: 'diff --git a/main.go b/main.go\n--- a/main.go\n+++ b/main.go\n@@ -1,1 +1,1 @@\n-old()\n+fixed()\n',
    },
    input: { op: 'write', path: 'main.go', content: 'fixed()\n' },
  },
}

function seed(events: WFEvent[], roundsLeft = 2, edit?: string, standingKey?: string) {
  vi.spyOn(liveClient, 'fetchApprovals').mockResolvedValue([
    {
      checkpointId: 'cp1',
      nodeId: 'apply-fix',
      status: 'pending',
      revise: 'fixer',
      roundsLeft,
      edit,
      standingKey,
    },
  ])
  const actions = {
    approve: vi.fn(async () => undefined),
    reject: vi.fn(async () => undefined),
    requestChanges: vi.fn(async () => undefined),
  }
  useLive.setState({
    live: {
      ...emptyLive(['fixer', 'apply-fix']),
      executionId: 'e1',
      state: 'paused',
      events,
      totalCostUsd: 0.25,
      totalTokens: 20,
    },
    audit: {
      executionId: 'e1',
      workflow: {
        budget: { maxCostUsd: 1 },
        nodes: [{ id: 'fixer' }, { id: 'apply-fix' }],
      },
    } as unknown as Audit,
    connected: false,
    ...actions,
  })
  return actions
}

describe('ReviewPanel', () => {
  it('shows the complete change and approves it', async () => {
    const { approve } = seed([requested])
    render(<ReviewPanel />)
    expect(screen.getByText('write 12 bytes to main.go')).toBeInTheDocument()
    expect(screen.getByText('$0.7500 left')).toBeInTheDocument()
    expect(document.querySelector('.diff-code-insert')).toHaveTextContent('fixed()')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Request changes' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Approve this step' }))
    expect(approve).toHaveBeenCalledWith('cp1', undefined, false)
    expect(screen.queryByRole('checkbox')).toBeNull() // nowhere to keep it
  })

  it('shows the text a web request publishes as text', () => {
    seed([{ ...requested, payload: {
      checkpointId: 'cp1',
      mutation: { operation: 'http.POST', summary: 'POST https://api.github.com/x', url: 'https://api.github.com/x', method: 'POST' },
      input: { method: 'POST', bodyJson: { body: 'Looks good.\n\n- One note.', event: 'COMMENT' } },
    } }])
    render(<ReviewPanel />)
    const sent = screen.getByRole('region', { name: 'Sends body' })
    expect(sent.querySelector('p')?.textContent).toBe('Looks good.\n\n- One note.')
    expect(screen.queryByRole('region', { name: 'Sends event' })).toBeNull()
    expect(screen.getByText('Tool input').closest('details')).not.toHaveAttribute('open')
  })

  it('lets an approval answer in later runs, and says what it covers', async () => {
    const mutation = { ...(requested.payload!.mutation as object), text: 'content' }
    const { approve } = seed([{ ...requested, payload: { ...requested.payload, mutation } }], 2, undefined, 'k1')
    const first = render(<ReviewPanel />)
    fireEvent.click(await screen.findByRole('checkbox', { name: "Don't ask again to write to main.go" }))
    expect(screen.getByText(/Later runs skip this review, whatever the text is/)).toBeInTheDocument()

    first.unmount() // the choice stays while the person looks elsewhere
    render(<ReviewPanel />)
    expect(await screen.findByRole('checkbox')).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Approve this step' }))
    expect(approve).toHaveBeenCalledWith('cp1', undefined, true)
  })

  it('approves what the person made of the change, and keeps it while they look elsewhere', async () => {
    const mutation = { ...(requested.payload!.mutation as object), text: 'content' }
    const { approve } = seed([{ ...requested, payload: { ...requested.payload, mutation } }], 2, 'fixer')
    const first = render(<ReviewPanel />)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit file' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'New lines of main.go' }), {
      target: { value: 'fixed(ctx)' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByText(/You changed what Fixer wrote/)).toBeInTheDocument()

    first.unmount()
    render(<ReviewPanel />)
    expect(document.querySelector('.diff-code-insert')).toHaveTextContent('fixed(ctx)')
    fireEvent.click(screen.getByRole('button', { name: 'Approve with my edits' }))
    // The whole file, with the final line end it had.
    expect(approve).toHaveBeenCalledWith('cp1', 'fixed(ctx)\n', false)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo my edits' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Undo my edits' }))
    expect(await screen.findByRole('button', { name: 'Approve this step' })).toBeInTheDocument()
  })

  it('leads to the run once it is decided, and stays when it could not be', async () => {
    const { approve } = seed([requested])
    render(
      <>
        <ReviewPanel />
        <Timeline collapsed onToggleCollapsed={() => {}} />
      </>,
    )
    const button = screen.getByRole('button', { name: 'Approve this step' })
    await waitFor(() => expect(button).toBeEnabled())
    approve.mockRejectedValueOnce(new Error('The server is gone.'))
    fireEvent.click(button)
    await screen.findByText('The server is gone.')
    const run = screen.getByRole('button', { name: /^Run activity: Paused/ })
    expect(run).not.toHaveFocus()
    fireEvent.click(button)
    await waitFor(() => expect(run).toHaveFocus())
  })

  it('sends required feedback to the revision target', async () => {
    const { requestChanges } = seed([requested])
    render(<ReviewPanel />)
    const button = screen.getByRole('button', { name: 'Request changes' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(screen.getByText('2 of 3 revisions left.')).toBeInTheDocument()
    const send = screen.getByRole('button', { name: 'Send to Fixer' })
    expect(send).toBeDisabled()
    fireEvent.change(screen.getByLabelText('What should Fixer change?'), {
      target: { value: 'Keep the old name.' },
    })
    fireEvent.click(send)
    expect(requestChanges).toHaveBeenCalledWith('cp1', 'Keep the old name.')
  })

  it('offers only approve and reject once the rounds are spent', async () => {
    const { reject } = seed([requested], 0)
    render(<ReviewPanel />)
    await screen.findByText(/Fixer has used all 3 revisions/)
    expect(
      screen.getByRole('button', { name: 'Request changes' }),
    ).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    fireEvent.change(screen.getByLabelText('Reason (optional)'), {
      target: { value: 'Wrong file.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Reject and stop run' }))
    expect(reject).toHaveBeenCalledWith('cp1', 'Wrong file.')
  })

  it('lists the decisions of a recorded run in order', () => {
    seed([
      requested,
      {
        ...requested,
        type: 'ApprovalChangesRequested',
        timestamp: '2026-12-05T10:01:00Z',
        payload: {
          checkpointId: 'cp1',
          revise: 'fixer',
          round: 1,
          feedback: 'Keep the old name.',
        },
      },
      {
        ...requested,
        timestamp: '2026-12-05T10:02:00Z',
        payload: { ...requested.payload, checkpointId: 'cp2' },
      },
      {
        ...requested,
        type: 'ApprovalGranted',
        timestamp: '2026-12-05T10:03:00Z',
        payload: { checkpointId: 'cp2', edited: { nodeId: 'fixer' } },
      },
    ])
    render(<DecisionHistory />)
    const items = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(items[0]).toContain('Review requested')
    expect(items[1]).toContain('Changes requested, round 1 → Fixer')
    expect(items[1]).toContain('Keep the old name.')
    expect(items[2]).toContain('Review requested')
    expect(items[3]).toContain('Approved with edits')
  })

  it('is on the page of a run, over every tab, and never in Run activity', () => {
    seed([requested])
    const review = { name: 'Review' }
    const panel = render(<Timeline />)
    expect(screen.queryByRole('region', review)).toBeNull()
    panel.unmount()
    render(<Timeline page={{ onShowStep: () => {} }} />)
    fireEvent.click(screen.getByRole('button', { name: 'logs' }))
    expect(screen.getByRole('region', review)).toBeVisible()
  })
})
