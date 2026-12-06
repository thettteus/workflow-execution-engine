import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Audit } from '../core/audit'
import { emptyLive, type WFEvent } from '../core/live'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { DecisionHistory, ReviewPanel } from './ReviewPanel'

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

function seed(events: WFEvent[], roundsLeft = 2) {
  vi.spyOn(liveClient, 'fetchApprovals').mockResolvedValue([
    {
      checkpointId: 'cp1',
      nodeId: 'apply-fix',
      status: 'pending',
      revise: 'fixer',
      roundsLeft,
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
    expect(screen.getByText('fixed()')).toBeInTheDocument()
    expect(
      screen.getByText('Approval applies to this step only.'),
    ).toBeInTheDocument()
    await screen.findByText(/sends feedback to fixer. 2 of 3 revisions left/)
    fireEvent.click(screen.getByRole('button', { name: 'Approve this step' }))
    expect(approve).toHaveBeenCalledWith('cp1')
  })

  it('sends required feedback to the revision target', async () => {
    const { requestChanges } = seed([requested])
    render(<ReviewPanel />)
    const button = screen.getByRole('button', { name: 'Request changes' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    const send = screen.getByRole('button', { name: 'Send to fixer' })
    expect(send).toBeDisabled()
    fireEvent.change(screen.getByLabelText('What should fixer change?'), {
      target: { value: 'Keep the old name.' },
    })
    fireEvent.click(send)
    expect(requestChanges).toHaveBeenCalledWith('cp1', 'Keep the old name.')
  })

  it('offers only approve and reject once the rounds are spent', async () => {
    const { reject } = seed([requested], 0)
    render(<ReviewPanel />)
    await screen.findByText(/fixer has used all 3 revisions/)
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
        payload: { checkpointId: 'cp2' },
      },
    ])
    render(<DecisionHistory />)
    const items = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(items[0]).toContain('Review requested')
    expect(items[1]).toContain('Changes requested, round 1 → fixer')
    expect(items[1]).toContain('Keep the old name.')
    expect(items[2]).toContain('Review requested')
    expect(items[3]).toContain('Approved')
  })
})
