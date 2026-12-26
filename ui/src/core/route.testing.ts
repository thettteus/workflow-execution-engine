import type { Box } from './route'

// Every corner of a route, as drawn before rounding.
function corners(path: string): [number, number][] {
  return [...path.matchAll(/(?:M|L|Q)(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
}
/** behind says whether a drawn route passes under a card. */
export function behind(path: string, box: Box): boolean {
  const points = corners(path)
  return points.slice(1).some(([bx, by], i) => {
    const [ax, ay] = points[i]
    return (
      Math.max(ax, bx) > box.x && Math.min(ax, bx) < box.x + box.width &&
      Math.max(ay, by) > box.y && Math.min(ay, by) < box.y + box.height
    )
  })
}
