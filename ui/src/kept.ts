import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { create } from 'zustand'

/** Everything kept, and what is open inside each view (browserHistory.ts). */
export const useKeptValues = create<Record<string, unknown>>(() => ({}))

/** useState that outlives the screen: coming back finds it as it was left. The
 *  key says what it belongs to, such as one run. */
export function useKept<T>(key: string, initial: T) {
  const [first] = useState(initial)
  const value = useKeptValues((s) => (s[key] === undefined ? first : (s[key] as T)))
  const set = useCallback(
    (next: T | ((now: T) => T)) =>
      useKeptValues.setState((s) => {
        const now = s[key] === undefined ? first : (s[key] as T)
        const value =
          typeof next === 'function' ? (next as (now: T) => T)(now) : next
        // Choosing what is on screen is no change, nor a new place to go back to.
        return value === now ? s : { [key]: value }
      }),
    [key, first],
  )
  return [value, set] as const
}

const places = new Map<string, { top: number; end: boolean }>()

/** The next visit starts at the end again. */
export const forgetPlace = (key: string) => places.delete(key)

/** Keeps where a list was scrolled to. While it follows, it stays at its end as
 *  it grows or changes size, until the person scrolls up. `fromStart` stops it
 *  at the start of its last part, so a long one is read from there. Give the
 *  element the same key, so each place has an element of its own. */
export function useKeptScroll<E extends HTMLElement>(
  key: string,
  follow = false,
  fromStart = false,
) {
  const box = useRef<E>(null)
  const put = useRef(-1)
  /** Where following leads. */
  const goal = useCallback(() => {
    const { scrollHeight, clientHeight, lastElementChild } = box.current!
    const end = scrollHeight - clientHeight
    return fromStart && lastElementChild instanceof HTMLElement
      ? Math.max(0, Math.min(end, lastElementChild.offsetTop - 8))
      : end
  }, [fromStart])
  const keep = useCallback(() => {
    const at = box.current
    if (!at || !follow || places.get(key)?.end === false) return
    // Further on is the person reading, unless following left it there.
    if (at.scrollTop < goal() || Math.abs(at.scrollTop - put.current) < 2)
      at.scrollTop = put.current = goal()
  }, [key, follow, goal])
  const arrive = useEffectEvent((key: string) => {
    const place = places.get(key)
    const leads = follow && place?.end !== false
    box.current?.scrollTo({
      top: Math.max(place?.top ?? 0, leads ? goal() : 0),
      behavior: 'instant',
    })
  })
  useLayoutEffect(() => arrive(key), [key])
  // After every render: what makes it grow is drawn by its children.
  useLayoutEffect(keep)
  useEffect(() => {
    const size = new ResizeObserver(keep)
    if (box.current) size.observe(box.current)
    return () => size.disconnect()
  }, [keep])
  const onScroll = useCallback(() => {
    const { scrollTop } = box.current!
    const before = places.get(key)
    // On its way down it still follows.
    const on = follow && before?.end !== false && scrollTop >= (before?.top ?? 0)
    places.set(key, { top: scrollTop, end: on || scrollTop > goal() - 24 })
  }, [key, follow, goal])
  return { ref: box, onScroll }
}
