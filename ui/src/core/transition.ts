import { flushSync } from 'react-dom'

export type Direction = 'switch' | 'forward' | 'back' | 'panel'

let updating = false
let last: Promise<unknown> = Promise.resolve()

/** Changes the screen and lets the browser animate from the old one to the new
 *  one: `forward` into a detail, `back` out of it, `switch` between views,
 *  `panel` for what opens and closes around the canvas. The movement itself is in
 *  index.css. Without browser support it just changes. A change made during
 *  another one is part of it. Resolves once the new screen is there, for moving
 *  focus into it. */
export async function transition(update: () => void, direction: Direction = 'switch') {
  if (updating) return update()
  document.documentElement.dataset.nav = direction
  if (!document.startViewTransition || document.hidden) {
    update()
    return
  }
  const change = document.startViewTransition(() => {
    updating = true
    try {
      flushSync(update)
    } finally {
      updating = false
    }
  })
  // A newer change skips this one, which is not an error.
  for (const done of [change.ready, change.finished]) done.catch(() => {})
  last = change.updateCallbackDone
  await last
}

/** Resolves once what was just asked for is on screen, for moving focus to it. */
export const onScreen = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => void last.then(() => done(), () => done())),
  )
