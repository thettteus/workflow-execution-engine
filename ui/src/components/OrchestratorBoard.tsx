import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

export interface DashboardCard {
  id: string
  title: string
  /** Takes the full width and brings its own heading, so the title only shows
   *  while cards are being arranged. */
  lead?: boolean
  actions?: ReactNode
  content: ReactNode
}

interface DragPosition {
  id: string
  over: string | null
  x: number
  y: number
}

function savedOrder(storageKey: string, ids: string[]) {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(storageKey) ?? 'null',
    )
    if (Array.isArray(value)) {
      const valid = value.filter((id): id is string => ids.includes(id))
      return [...new Set([...valid, ...ids])]
    }
  } catch {
    // The default layout also works when browser storage is unavailable.
  }
  return ids
}

export function OrchestratorBoard({
  server,
  cards,
  actions,
  notice,
}: {
  server: string
  cards: DashboardCard[]
  actions: ReactNode
  notice?: ReactNode
}) {
  const storageKey = `wee.orchestrator.layout:${server}`
  const ids = cards.map((card) => card.id)
  const [order, setOrder] = useState(() => savedOrder(storageKey, ids))
  const [arranging, setArranging] = useState(false)
  const [drag, setDrag] = useState<DragPosition | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [storageError, setStorageError] = useState(false)
  const grid = useRef<HTMLDivElement>(null)
  const stopTracking = useRef<(() => void) | null>(null)
  const cardById = new Map(cards.map((card) => [card.id, card]))

  useEffect(() => () => stopTracking.current?.(), [])

  function save(next: string[], message: string) {
    setOrder(next)
    setAnnouncement(message)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }

  function move(id: string, targetIndex: number) {
    const index = order.indexOf(id)
    if (
      index === targetIndex ||
      index < 0 ||
      targetIndex < 0 ||
      targetIndex >= order.length
    )
      return
    const next = [...order]
    next.splice(index, 1)
    next.splice(targetIndex, 0, id)
    save(
      next,
      `${cardById.get(id)?.title} moved to position ${targetIndex + 1} of ${order.length}.`,
    )
  }

  function start(event: ReactPointerEvent<HTMLDivElement>, id: string) {
    if (!event.isPrimary || event.button !== 0) return
    stopTracking.current?.()
    const { pointerId, clientX: startX, clientY: startY } = event
    let moved = false

    function track(event: PointerEvent) {
      if (event.pointerId !== pointerId) return
      const { clientX: x, clientY: y } = event
      if (!moved && Math.hypot(x - startX, y - startY) < 6) return
      moved = true
      setDrag({ id, over: targetAt(x, y), x, y })
    }

    function drop(event: MouseEvent) {
      if ('pointerId' in event && event.pointerId !== pointerId) return
      const over = moved ? targetAt(event.clientX, event.clientY) : null
      if (over) move(id, order.indexOf(over))
      stop()
    }

    function cancelWithKey(event: KeyboardEvent) {
      if (event.key === 'Escape') stop()
    }

    function stop() {
      removeListeners()
      setDrag(null)
    }

    function removeListeners() {
      window.removeEventListener('pointermove', track, true)
      window.removeEventListener('pointerup', drop, true)
      window.removeEventListener('mouseup', drop, true)
      window.removeEventListener('pointercancel', stop, true)
      window.removeEventListener('keydown', cancelWithKey, true)
      window.removeEventListener('blur', stop)
      stopTracking.current = null
    }

    // Track on the window so releasing over another card ends the gesture.
    window.addEventListener('pointermove', track, true)
    window.addEventListener('pointerup', drop, true)
    window.addEventListener('mouseup', drop, true)
    window.addEventListener('pointercancel', stop, true)
    window.addEventListener('keydown', cancelWithKey, true)
    window.addEventListener('blur', stop)
    stopTracking.current = removeListeners
  }

  function targetAt(x: number, y: number) {
    const section = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>('[data-orchestrator-card]')
    return section && grid.current?.contains(section)
      ? (section.dataset.orchestratorCard ?? null)
      : null
  }

  return (
    <div className="orchestrator-inner">
      <header className="orchestrator-heading">
        <div>
          <h1 id="orchestrator-title">Orchestrator</h1>
        </div>
        <div className="orchestrator-row-actions">
          {actions}
          <button
            className={arranging ? 'btn btn-primary' : 'btn'}
            type="button"
            aria-expanded={arranging}
            aria-controls="orchestrator-layout-controls"
            onClick={() => {
              stopTracking.current?.()
              setDrag(null)
              setArranging((value) => !value)
              setAnnouncement('')
            }}
          >
            {arranging ? 'Done' : 'Arrange cards'}
          </button>
        </div>
      </header>
      <div id="orchestrator-layout-controls" hidden={!arranging}>
        {arranging && (
          <div className="orchestrator-arrange">
            <p>
              Drag a card by its handle or use the arrow buttons. This browser
              remembers the order.
            </p>
            <button
              className="btn"
              type="button"
              disabled={ids.every((id, index) => order[index] === id)}
              onClick={() => save(ids, 'Default card order restored.')}
            >
              Reset order
            </button>
          </div>
        )}
      </div>
      <span className="sr-only" role="status">
        {announcement}
      </span>
      {storageError && (
        <p className="orchestrator-layout-error" role="alert">
          Browser storage is unavailable. The card order could not be saved.
        </p>
      )}
      {notice}
      <div className="orchestrator-grid" ref={grid}>
        {order.map((id, index) => {
          const card = cardById.get(id)
          if (!card) return null
          return (
            <section
              className="orchestrator-card"
              data-orchestrator-card={id}
              data-lead={card.lead}
              data-dragging={drag?.id === id}
              data-drop-target={drag?.over === id && drag.id !== id}
              key={id}
              aria-labelledby={`orchestrator-card-${id}`}
            >
              <header
                className={
                  card.lead && !arranging ? 'sr-only' : 'orchestrator-card-header'
                }
              >
                <div className="orchestrator-card-title">
                  {arranging && (
                    <div
                      className="orchestrator-drag-handle"
                      title={`Drag ${card.title}`}
                      aria-hidden="true"
                      onPointerDown={(event) => start(event, id)}
                    >
                      <svg viewBox="0 0 16 16" fill="currentColor">
                        <path d="M5 3h2v2H5zm4 0h2v2H9zM5 7h2v2H5zm4 0h2v2H9zM5 11h2v2H5zm4 0h2v2H9z" />
                      </svg>
                    </div>
                  )}
                  <h2 id={`orchestrator-card-${id}`}>{card.title}</h2>
                </div>
                {arranging ? (
                  <div
                    className="orchestrator-card-reorder"
                    role="group"
                    aria-label={`Reorder ${card.title}`}
                  >
                    <MoveButton
                      title={`Move ${card.title} earlier`}
                      disabled={index === 0}
                      direction="up"
                      onClick={() => move(id, index - 1)}
                    />
                    <MoveButton
                      title={`Move ${card.title} later`}
                      disabled={index === order.length - 1}
                      direction="down"
                      onClick={() => move(id, index + 1)}
                    />
                  </div>
                ) : (
                  card.actions
                )}
              </header>
              {card.content}
            </section>
          )
        })}
      </div>
      {drag && (
        <div
          className="orchestrator-drag-label"
          style={{
            left: Math.min(drag.x + 12, window.innerWidth - 176),
            top: Math.max(4, drag.y - 40),
          }}
          aria-hidden="true"
        >
          {cardById.get(drag.id)?.title}
        </div>
      )}
    </div>
  )
}

function MoveButton({
  title,
  disabled,
  direction,
  onClick,
}: {
  title: string
  disabled: boolean
  direction: 'up' | 'down'
  onClick: () => void
}) {
  return (
    <button
      className="btn orchestrator-reorder-button"
      type="button"
      aria-label={title}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d={
            direction === 'up' ? 'M8 12V4m-3 3 3-3 3 3' : 'M8 4v8m-3-3 3 3 3-3'
          }
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}
