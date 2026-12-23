import { flushSync } from 'react-dom'

export type Direction = 'switch' | 'forward' | 'back'

/** Changes the screen and lets the browser animate from the old one to the new
 *  one: `forward` into a detail, `back` out of it, `switch` between views. The
 *  movement itself is in index.css. Without browser support it just changes.
 *  Resolves once the new screen is there, for moving focus into it. */
export async function transition(update: () => void, direction: Direction = 'switch') {
  document.documentElement.dataset.nav = direction
  if (!document.startViewTransition || document.hidden) {
    update()
    return
  }
  const change = document.startViewTransition(() => flushSync(update))
  // A newer change skips this one, which is not an error.
  for (const done of [change.ready, change.finished]) done.catch(() => {})
  await change.updateCallbackDone
}
