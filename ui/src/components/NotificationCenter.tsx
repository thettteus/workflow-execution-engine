import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { NotificationEventKey } from '../core/audit'
import { useEscape, useOutsidePress } from '../core/keyboard'
import {
  deliverBrowserNotification,
  deriveNotifications,
  mergeNotificationSettings,
  requestBrowserPermission,
  type AppNotification,
  type BrowserNotificationAPI,
} from '../core/notifications'
import { fetchSettings, saveSettings } from '../liveClient'
import { useLive } from '../liveStore'
import { RunMark } from './RunMark'

// The server's clock may run a little behind the browser's.
const CLOCK_SKEW_MS = 60_000
const TOAST_MS = 8_000

export function NotificationCenter({
  notificationApi = globalThis.Notification as
    BrowserNotificationAPI | undefined,
  onOpenRun,
  reviewShown = false,
}: {
  notificationApi?: BrowserNotificationAPI
  /** Opens the run an item is about, with its review if one waits. */
  onOpenRun?: (executionId: string) => void
  /** The review of the run on screen is open, so nothing has to point at it. */
  reviewShown?: boolean
}) {
  const serverUrl = useLive((s) => s.serverUrl)
  const settingsRevision = useLive((s) => s.settingsRevision)
  const live = useLive((s) => s.live)
  const [settings, setSettings] = useState(() => mergeNotificationSettings())
  const [items, setItems] = useState<AppNotification[]>([])
  const [toast, setToast] = useState<AppNotification | null>(null)
  const [held, setHeld] = useState(false)
  const [open, setOpen] = useState(false)
  const [permission, setPermission] = useState<NotificationPermission>(
    notificationApi?.permission ?? 'default',
  )
  const [browserError, setBrowserError] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const bell = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const toastRef = useRef<HTMLDivElement>(null)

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
  }, [serverUrl, settingsRevision])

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

  // Every item this session has shown, so one that was removed stays removed.
  const known = useRef(new Set<string>())
  useEffect(() => {
    queueMicrotask(() => {
      const fresh = derived.filter((item) => !known.current.has(item.id))
      if (fresh.length === 0) return
      for (const item of fresh) {
        known.current.add(item.id)
        deliverBrowserNotification(
          item,
          Boolean(settings.browserEnabled),
          document.hasFocus(),
          notificationApi,
        )
      }
      setItems((prev) => [...fresh.toReversed(), ...prev].slice(0, 50))
      setToast(fresh.at(-1)!)
    })
  }, [derived, notificationApi, settings.browserEnabled])

  function closeList() {
    leave(panel.current, () => setOpen(false))
  }

  function hideToast() {
    const shown = toast
    leave(toastRef.current, () => {
      setToast((now) => (now === shown ? null : now))
      setHeld(false)
    })
  }

  // Everything a toast says stays in the list, so any way out may hide it.
  const showToast =
    toast !== null &&
    !open &&
    !(reviewShown && toast.key === 'approval-needed')
  useEscape(showToast, hideToast)
  useOutsidePress(showToast, toastRef, hideToast)
  useEffect(() => {
    // A run that waits for a person keeps its toast until the person acts.
    if (!showToast || held || toast.key === 'approval-needed') return
    const timer = window.setTimeout(
      () =>
        // A toast that came meanwhile stays.
        leave(toastRef.current, () =>
          setToast((now) => (now === toast ? null : now)),
        ),
      TOAST_MS,
    )
    return () => window.clearTimeout(timer)
  }, [showToast, held, toast])

  useEscape(open, () => {
    bell.current?.focus()
    closeList()
  })
  useOutsidePress(open, root, closeList)

  const unread = items.filter((item) => !item.read).length

  function toggleList() {
    setItems((prev) => prev.map((item) => ({ ...item, read: true })))
    setToast(null)
    if (open) closeList()
    else setOpen(true)
  }

  function openRun(item: AppNotification) {
    setItems((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, read: true } : i)),
    )
    setOpen(false)
    setToast(null)
    onOpenRun?.(item.executionId)
  }

  const browserOn = permission === 'granted' && settings.browserEnabled

  async function toggleBrowser() {
    setBrowserError(null)
    try {
      if (!browserOn) {
        const next = await requestBrowserPermission(notificationApi)
        setPermission(next)
        if (next !== 'granted') return
      }
      const saved = await fetchSettings(serverUrl)
      await saveSettings(serverUrl, {
        ...saved,
        notifications: {
          ...mergeNotificationSettings(saved.notifications),
          browserEnabled: !browserOn,
        },
      })
      useLive.getState().settingsSaved()
    } catch (error) {
      setBrowserError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <>
      {/* On body: the dock's blur would otherwise hold it inside the dock. */}
      {showToast &&
        createPortal(
          <div
            key={toast.id}
            ref={toastRef}
            className="notification-toast"
            role="status"
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
          >
            <Notice
              item={toast}
              onOpen={onOpenRun && (() => openRun(toast))}
              dismissLabel="Hide"
              onDismiss={hideToast}
            />
          </div>,
          document.body,
        )}
      <div className="notification-slot" ref={root}>
        <button
          ref={bell}
          type="button"
          className="dock-item"
          onClick={toggleList}
          aria-expanded={open}
          aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}
        >
          <BellIcon />
          {unread > 0 && (
            <span className="absolute right-0.5 top-0.5 rounded-full bg-[#d92d20] px-1 text-xs font-semibold text-[white]">
              {unread}
            </span>
          )}
        </button>
        {open && (
          <div
            ref={panel}
            className="notification-popover"
            role="dialog"
            aria-label="Notifications"
          >
            <header>
              <h2>Notifications</h2>
              {items.length > 0 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setItems([])
                    bell.current?.focus()
                  }}
                >
                  Clear all
                </button>
              )}
            </header>
            {items.length === 0 ? (
              <div className="notification-empty">
                <BellIcon />
                <strong>Nothing new</strong>
                <p>Finished runs, failures and reviews show up here.</p>
              </div>
            ) : (
              <ul data-arrows="y">
                {items.map((item) => (
                  <li key={item.id}>
                    <Notice
                      item={item}
                      onOpen={onOpenRun && (() => openRun(item))}
                      dismissLabel="Remove"
                      onDismiss={() => {
                        setItems((prev) => prev.filter((i) => i !== item))
                        bell.current?.focus()
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
            {notificationApi && (
              <footer>
                <p role={browserError ? 'alert' : undefined}>
                  {browserError ??
                    (permission === 'denied'
                      ? 'This browser blocks notifications from WEE.'
                      : 'Browser alerts in the background')}
                </p>
                {permission !== 'denied' && (
                  <button
                    type="button"
                    className="text-button"
                    aria-label={`Turn ${browserOn ? 'off' : 'on'} browser notifications`}
                    onClick={() => void toggleBrowser()}
                  >
                    Turn {browserOn ? 'off' : 'on'}
                  </button>
                )}
              </footer>
            )}
          </div>
        )}
      </div>
    </>
  )
}

const standing: Record<NotificationEventKey, string> = {
  finished: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
  'budget-warning': 'near-limit',
  'budget-exceeded': 'over-limit',
  'contract-violation': 'over-limit',
  'approval-needed': 'paused',
}

/** One notification: pressing it opens its run. */
function Notice({
  item,
  onOpen,
  dismissLabel,
  onDismiss,
}: {
  item: AppNotification
  onOpen?: () => void
  dismissLabel: string
  onDismiss: () => void
}) {
  const at = new Date(item.createdAt)
  const today = at.toDateString() === new Date().toDateString()
  const text = (
    <>
      <RunMark state={standing[item.key]} />
      <span className="notice-text">
        <strong>{item.title}</strong>
        <span>{item.body}</span>
        {onOpen && item.key === 'approval-needed' && (
          <span className="btn btn-primary">Review</span>
        )}
      </span>
      <time dateTime={at.toISOString()}>
        {today
          ? at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
          : at.toLocaleDateString([], { month: 'short', day: 'numeric' })}
      </time>
    </>
  )
  return (
    <div className="notice">
      {onOpen ? (
        <button type="button" className="notice-open" onClick={onOpen}>
          {text}
        </button>
      ) : (
        <div className="notice-open">{text}</div>
      )}
      <button
        type="button"
        className="icon-button"
        aria-label={`${dismissLabel} notification`}
        title={dismissLabel}
        onClick={onDismiss}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
        </svg>
      </button>
    </div>
  )
}

/** Fades an element out before it is taken away. */
function leave(element: HTMLElement | null, then: () => void) {
  if (!element?.animate) return then()
  void element
    .animate({ opacity: 0 }, { duration: 110, easing: 'ease-in', fill: 'forwards' })
    .finished.then(then, then)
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
