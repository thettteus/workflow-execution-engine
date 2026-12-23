import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'

import { useEscape } from '../core/keyboard'
import {
  deliverBrowserNotification,
  deriveNotifications,
  mergeNotificationSettings,
  requestBrowserPermission,
  type AppNotification,
  type BrowserNotificationAPI,
} from '../core/notifications'
import { fetchSettings } from '../liveClient'
import { useLive } from '../liveStore'

// The server's clock may run a little behind the browser's.
const CLOCK_SKEW_MS = 60_000

export function NotificationCenter({
  notificationApi = globalThis.Notification as
    BrowserNotificationAPI | undefined,
  onReview,
}: {
  notificationApi?: BrowserNotificationAPI
  /** Opens the review panel of the run a "Review needed" item is about. */
  onReview?: (executionId: string) => void
}) {
  const serverUrl = useLive((s) => s.serverUrl)
  const live = useLive((s) => s.live)
  const [settings, setSettings] = useState(() => mergeNotificationSettings())
  const [items, setItems] = useState<AppNotification[]>([])
  const [open, setOpen] = useState(false)
  const [permission, setPermission] = useState<NotificationPermission>(
    notificationApi?.permission ?? 'default',
  )

  useEffect(() => {
    let cancelled = false
    fetchSettings(serverUrl)
      .then((s) => {
        if (!cancelled) setSettings(mergeNotificationSettings(s.notifications))
      })
      .catch(() => {
        if (!cancelled) setSettings(mergeNotificationSettings())
      })
    return () => {
      cancelled = true
    }
  }, [serverUrl])

  const [openedAt] = useState(Date.now)
  // Opening an old run is reading, not news. Only what happened since the app
  // opened notifies, and a run that still waits for a review.
  const derived = useMemo(() => {
    const all = deriveNotifications(live, settings)
    const waiting = live.state === 'paused' ? all.at(-1) : undefined
    return all.filter(
      (item) => item === waiting || item.createdAt >= openedAt - CLOCK_SKEW_MS,
    )
  }, [live, settings, openedAt])

  useEffect(() => {
    queueMicrotask(() => {
      setItems((prev) => {
        const known = new Set(prev.map((item) => item.id))
        const fresh = derived.filter((item) => !known.has(item.id))
        for (const item of fresh) {
          deliverBrowserNotification(
            item,
            Boolean(settings.browserEnabled),
            document.hasFocus(),
            notificationApi,
          )
        }
        return fresh.length === 0
          ? prev
          : [...fresh.reverse(), ...prev].slice(0, 50)
      })
    })
  }, [derived, notificationApi, settings.browserEnabled])

  useEscape(open, () => setOpen(false))

  const unread = items.filter((item) => !item.read).length
  const latest = items[0]

  function dismiss(id: string) {
    setItems((prev) => prev.filter((item) => item.id !== id))
  }

  function markAllRead() {
    setItems((prev) => prev.map((item) => ({ ...item, read: true })))
  }

  function review(item: AppNotification) {
    setItems((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, read: true } : i)),
    )
    setOpen(false)
    onReview?.(item.executionId)
  }

  function reviewButton(item: AppNotification) {
    return (
      item.key === 'approval-needed' &&
      onReview && (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => review(item)}
        >
          Review
        </button>
      )
    )
  }

  async function enableBrowser() {
    const next = await requestBrowserPermission(notificationApi)
    setPermission(next)
  }

  return (
    <>
      {/* On body: the dock's blur would otherwise hold it inside the dock. */}
      {latest && !latest.read && createPortal(
        <div className="notification-toast fixed z-50 w-80 max-w-[calc(100vw-2rem)] rounded border border-neutral-200 bg-white p-3 text-sm shadow-lg">
          <div className="notification-row">
            <div>
              <div className="font-semibold text-neutral-900">
                {latest.title}
              </div>
              <div className="mt-1 text-xs text-neutral-600">{latest.body}</div>
            </div>
            <div
              className="action-cluster"
              role="group"
              aria-label="Actions for this notification"
            >
              {reviewButton(latest)}
              <button
                type="button"
                className="btn"
                onClick={() => dismiss(latest.id)}
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      <div className="relative">
        <button
          type="button"
          className="dock-item"
          onClick={() => {
            markAllRead()
            setOpen((o) => !o)
          }}
          aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}
        >
          <BellIcon />
          {unread > 0 && (
            <span className="absolute right-0.5 top-0.5 rounded-full bg-red-600 px-1 text-[10px] font-semibold text-[white]">
              {unread}
            </span>
          )}
        </button>
        {open && (
          <div className="notification-popover absolute z-50 w-96 max-w-[calc(100vw-1.5rem)] rounded border border-neutral-200 bg-white p-2 text-sm shadow-lg">
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-neutral-200 pb-2">
              <div className="font-semibold text-neutral-900">
                Notifications
              </div>
              <div
                className="action-cluster"
                role="group"
                aria-label="Browser notifications"
              >
                {permission === 'granted' ? (
                  <span className="token-muted text-xs">
                    Browser permission granted
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void enableBrowser()}
                  >
                    Enable browser notifications
                  </button>
                )}
              </div>
            </div>
            {items.length === 0 ? (
              <p className="px-1 py-2 text-xs text-neutral-500">
                No notifications yet.
              </p>
            ) : (
              <ul className="max-h-80 space-y-1 overflow-auto">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="rounded border border-neutral-100 p-2"
                  >
                    <div className="notification-row">
                      <div>
                        <div className="font-medium text-neutral-900">
                          {item.title}
                        </div>
                        <div className="mt-0.5 text-xs text-neutral-600">
                          {item.body}
                        </div>
                      </div>
                      <div
                        className="action-cluster"
                        role="group"
                        aria-label="Actions for this notification"
                      >
                        {reviewButton(item)}
                        <button
                          type="button"
                          className="btn"
                          onClick={() => dismiss(item.id)}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </>
  )
}

function BellIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
      <path
        d="M5 6.5a3 3 0 1 1 6 0c0 2 .7 3 1.3 3.8H3.7C4.3 9.5 5 8.5 5 6.5ZM6.7 12.2a1.5 1.5 0 0 0 2.6 0"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.4"
      />
    </svg>
  )
}
