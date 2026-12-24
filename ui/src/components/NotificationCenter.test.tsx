import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

const finished = () =>
  reduceAll([
    ev({
      type: 'ExecutionStarted',
      payload: { workflow: 'demo', version: '1.0.0' },
    }),
    ev({ type: 'ExecutionFinished', payload: { state: 'succeeded' } }),
  ])
const press = (target: Element) =>
  fireEvent(target, new MouseEvent('pointerdown', { bubbles: true }))
const bell = () => screen.getByRole('button', { name: /^Notifications/ })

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

    act(() => useLive.setState({ live: finished() }))

    expect(await screen.findByText('Run finished')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: /Notifications, 1 unread/ }),
    )
    const list = within(screen.getByRole('dialog', { name: 'Notifications' }))
    expect(list.getByText('Run finished')).toBeInTheDocument()
    expect(list.getByText('Demo')).toBeInTheDocument()
  })

  it.each([
    ['Esc', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
    ['a press outside', () => press(document.body)],
    ['its own button', () => fireEvent.click(screen.getByRole('button', { name: 'Hide notification' }))],
  ])('hides the toast on %s and keeps it unread in the list', async (_, hide) => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    useLive.setState({ live: finished() })
    render(<NotificationCenter notificationApi={undefined} />)

    press(await screen.findByText('Run finished'))
    expect(screen.getByText('Run finished')).toBeInTheDocument()
    hide()
    expect(screen.queryByText('Run finished')).not.toBeInTheDocument()
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread')
  })

  it('hides a toast by itself, unless the run waits for a person', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    vi.useFakeTimers()
    try {
      useLive.setState({ live: finished() })
      render(<NotificationCenter notificationApi={undefined} />)
      await act(async () => {})
      expect(screen.getByText('Run finished')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(8_000))
      expect(screen.queryByText('Run finished')).not.toBeInTheDocument()

      await act(async () =>
        useLive.setState({
          live: reduceAll([
            ev({ type: 'ApprovalRequested', nodeId: 'push', payload: { checkpointId: 'cp1' } }),
            ev({ type: 'ExecutionFinished', payload: { state: 'paused' } }),
          ]),
        }),
      )
      act(() => vi.advanceTimersByTime(60_000))
      expect(screen.getByText('Review needed')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a toast that arrives while the last one fades out', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    let fade = () => {}
    const finishedFading = new Promise<void>((resolve) => (fade = resolve))
    vi.useFakeTimers()
    // jsdom has no animations.
    Object.assign(HTMLElement.prototype, {
      animate: () => ({ finished: finishedFading }),
    })
    try {
      useLive.setState({ live: finished() })
      render(<NotificationCenter notificationApi={undefined} />)
      await act(async () => {})
      act(() => vi.advanceTimersByTime(8_000))
      await act(async () =>
        useLive.setState({
          live: reduceAll([
            ev({ type: 'ApprovalRequested', nodeId: 'push', payload: { checkpointId: 'cp1' } }),
            ev({ type: 'ExecutionFinished', payload: { state: 'paused' } }),
          ]),
        }),
      )
      await act(async () => fade())
      expect(screen.getByText('Review needed')).toBeInTheDocument()
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'animate')
      vi.useRealTimers()
    }
  })

  it('does not point at a review that is already on screen', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    useLive.setState({
      live: reduceAll([
        ev({ type: 'ApprovalRequested', nodeId: 'push', payload: { checkpointId: 'cp1' } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'paused' } }),
      ]),
    })
    const { rerender } = render(<NotificationCenter notificationApi={undefined} reviewShown />)

    expect(
      await screen.findByRole('button', { name: 'Notifications, 1 unread' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Review needed')).not.toBeInTheDocument()

    rerender(<NotificationCenter notificationApi={undefined} />)
    expect(screen.getByText('Review needed')).toBeInTheDocument()
  })

  it('closes the list on Esc or a press outside, and opens the run of an item', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const onOpenRun = vi.fn()
    useLive.setState({ live: finished() })
    render(<NotificationCenter notificationApi={undefined} onOpenRun={onOpenRun} />)
    await screen.findByText('Run finished')

    fireEvent.click(bell())
    press(screen.getByText('Run finished'))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(bell()).toHaveFocus()

    fireEvent.click(bell())
    press(document.body)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(bell())
    fireEvent.click(screen.getByRole('button', { name: /^Run finished/ }))
    expect(onOpenRun).toHaveBeenCalledExactlyOnceWith('exec-1')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps a removed item away when the run reports something new', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const warning = ev({ type: 'BudgetWarning' })
    useLive.setState({ live: reduceAll([warning]) })
    render(<NotificationCenter notificationApi={undefined} />)
    await screen.findByText('Budget warning')
    fireEvent.click(bell())
    fireEvent.click(screen.getByRole('button', { name: 'Remove notification' }))

    act(() =>
      useLive.setState({
        live: reduceAll([
          warning,
          ev({ type: 'ExecutionFinished', payload: { state: 'succeeded' } }),
        ]),
      }),
    )
    expect(await screen.findByText('Run finished')).toBeInTheDocument()
    expect(screen.queryByText('Budget warning')).not.toBeInTheDocument()
  })

  it('turns browser notifications on in the settings, not only in the browser', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({ defaultBudgetUsd: 5 })
    const save = vi
      .spyOn(liveClient, 'saveSettings')
      .mockImplementation(async (_server, settings) => settings)
    const api = {
      permission: 'default',
      requestPermission: async () => 'granted',
    } as unknown as import('../core/notifications').BrowserNotificationAPI
    render(<NotificationCenter notificationApi={api} />)
    fireEvent.click(bell())
    fireEvent.click(screen.getByRole('button', { name: 'Turn on browser notifications' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        'http://127.0.0.1:7676',
        expect.objectContaining({
          defaultBudgetUsd: 5,
          notifications: expect.objectContaining({ browserEnabled: true }),
        }),
      ),
    )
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
