import { useEffect, useEffectEvent, useLayoutEffect, type RefObject } from 'react'

export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.matches('input:not([type="checkbox"], [type="radio"]), textarea, select') ||
      target.isContentEditable)
  )
}

const closers: (() => void)[] = []
let overlayOpen = false

// Dialogs and the command palette close themselves. This looks before they do,
// so one Esc never closes a dialog and the panel behind it.
function lookForOverlay(e: KeyboardEvent) {
  if (e.key === 'Escape')
    overlayOpen = document.querySelector('dialog[open], [cmdk-dialog]') !== null
}

function closeTop(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || overlayOpen)
    return
  // The first Esc leaves the field; what was typed stays.
  if (isEditableTarget(e.target)) {
    ;(e.target as HTMLElement).blur()
    return
  }
  const close = closers.at(-1)
  if (!close) return
  e.preventDefault()
  close()
}

/** Esc closes what opened last: one step back for each press. */
export function useEscape(active: boolean, onEscape: () => void) {
  const close = useEffectEvent(onEscape)
  useEffect(() => {
    if (!active) return
    const own = () => close()
    if (closers.push(own) === 1) {
      window.addEventListener('keydown', lookForOverlay, true)
      window.addEventListener('keydown', closeTop)
    }
    return () => {
      closers.splice(closers.indexOf(own), 1)
      if (closers.length === 0) {
        window.removeEventListener('keydown', lookForOverlay, true)
        window.removeEventListener('keydown', closeTop)
      }
    }
  }, [active])
}

/** A press anywhere outside the element closes it. It looks before the page
 *  does, because the canvas keeps presses to itself. */
export function useOutsidePress(
  active: boolean,
  inside: RefObject<HTMLElement | null>,
  onPress: () => void,
) {
  const close = useEffectEvent(onPress)
  useEffect(() => {
    if (!active) return
    function press(e: PointerEvent) {
      if (!inside.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', press, true)
    return () => document.removeEventListener('pointerdown', press, true)
  }, [active, inside])
}

const steps: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  Home: -Infinity,
  End: Infinity,
}

/** Arrow keys, Home and End move focus inside any element marked data-arrows:
 *  "x" for a row, "y" for a column, "xy" for either. */
export function moveFocus(e: KeyboardEvent) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)
    return
  const step = steps[e.key]
  if (!step || !(e.target instanceof HTMLElement) || isEditableTarget(e.target))
    return
  const group = e.target.closest<HTMLElement>('[data-arrows]')
  if (!group) return
  const across = group.dataset.arrows
  if (across === 'x' && /Up|Down/.test(e.key)) return
  if (across === 'y' && /Left|Right/.test(e.key)) return
  // In a list of cases that open, the arrows go from case to case.
  const kind =
    e.target.localName === 'summary'
      ? 'summary'
      : ':is(button:not(:disabled), a[href]):not([hidden] *, details *)'
  const items = [...group.querySelectorAll<HTMLElement>(kind)]
  const at = items.indexOf(e.target)
  if (at < 0) return
  e.preventDefault()
  items[Math.min(Math.max(at + step, 0), items.length - 1)].focus()
}

/** The ref of the field a dialog starts in. React's autoFocus runs before the
 *  dialog opens, which then focuses Close; the attribute is what it looks for. */
export function focusOnOpen(field: HTMLElement | null) {
  field?.setAttribute('autofocus', '')
}

/** Puts focus back where it was once a dialog is gone, unless what it opened
 *  took the focus. */
export function useReturnFocus(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return
    const from = document.activeElement
    return () => {
      // The page behind cannot take focus until the dialog has let go of it.
      window.setTimeout(() => {
        const now = document.activeElement
        if (from instanceof HTMLElement && (!now || now === document.body || now.closest('[cmdk-dialog]')))
          from.focus()
      })
    }
  }, [open])
}
