import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { emptyLive, reduceAll, type WFEvent } from '../core/live'
import { useLive } from '../liveStore'
import { NotificationCenter } from './NotificationCenter'

function ev(partial: Partial<WFEvent> & Pick<WFEvent, 'type'>): WFEvent {
  return {
    timestamp: partial.timestamp ?? new Date().toISOString(),
    executionId: 'exec-1',
    prevHash: 'x',
    ...partial,
  }
}

describe('NotificationCenter', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useLive.setState({ serverUrl: 'http://127.0.0.1:7676', live: emptyLive() })
  })

  it('shows a toast and retains it in the notification list', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({
      notifications: { enabled: true },
    })
    render(<NotificationCenter notificationApi={undefined} />)

    act(() => {
      useLive.setState({
        live: reduceAll([
          ev({
            type: 'ExecutionStarted',
            payload: { workflow: 'demo', version: '1.0.0' },
          }),
          ev({ type: 'ExecutionFinished', payload: { state: 'succeeded' } }),
        ]),
      })
    })

    expect(await screen.findByText('Run finished')).toBeInTheDocument()
    screen.getByRole('button', { name: /Notifications, 1 unread/ }).click()
    expect(screen.getAllByText(/demo@1.0.0/).length).toBeGreaterThan(0)
  })

  it('shows the latest outcome when a resumed run is loaded from history', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    useLive.setState({
      live: reduceAll([
        ev({ type: 'ExecutionFinished', payload: { state: 'failed' } }),
        ev({
          type: 'ExecutionFinished',
          timestamp: new Date(Date.now() + 1000).toISOString(),
          payload: { state: 'succeeded' },
        }),
      ]),
    })
    render(<NotificationCenter notificationApi={undefined} />)

    expect(await screen.findByText('Run finished')).toBeInTheDocument()
    expect(screen.queryByText('Run failed')).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: /Notifications, 2 unread/ }),
    )
    expect(screen.getByText('Run failed')).toBeInTheDocument()
  })

  it('stays quiet about an old run, unless it still waits for a review', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const old = { timestamp: '2026-07-22T12:00:00.000Z' }
    useLive.setState({ live: reduceAll([ev({ type: 'BudgetWarning', ...old }), ev({ type: 'ExecutionFinished', ...old, payload: { state: 'succeeded' } })]) })
    render(<NotificationCenter notificationApi={undefined} />)
    await act(async () => {})
    expect(screen.queryByText('Run finished')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument()

    act(() => {
      useLive.setState({
        live: reduceAll([
          ev({ type: 'ApprovalRequested', nodeId: 'push', ...old, payload: { checkpointId: 'cp1' } }),
          ev({ type: 'ExecutionFinished', ...old, payload: { state: 'paused' } }),
        ]),
      })
    })
    expect(await screen.findByText('Review needed')).toBeInTheDocument()
  })

  it('uses browser notification only when enabled, granted, and unfocused', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({
      notifications: { enabled: true, browserEnabled: true },
    })
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const constructed = vi.fn()
    class FakeNotification {
      static permission: NotificationPermission = 'granted'
      static requestPermission = vi.fn()
      constructor() {
        constructed()
      }
    }
    const api =
      FakeNotification as unknown as import('../core/notifications').BrowserNotificationAPI
    render(<NotificationCenter notificationApi={api} />)
    await waitFor(() => expect(liveClient.fetchSettings).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))

    act(() => {
      useLive.setState({
        live: reduceAll([
          ev({ type: 'ExecutionFinished', payload: { state: 'failed' } }),
        ]),
      })
    })

    await waitFor(() => expect(constructed).toHaveBeenCalled())
  })
})
