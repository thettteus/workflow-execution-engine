// Right-angle routes for the connections on the canvas. Every connection leaves
// a card on the right and enters the next on the left. One that skips cards runs
// in the free space between rows, so no line passes behind a card.

export interface Box {
  x: number
  y: number
  width: number
  height: number
}
export type Point = [x: number, y: number]
export interface Route {
  path: string
  /** Where a condition or the add control sits. */
  label: Point
}
interface Link {
  id: string
  source: string
  target: string
}

/** Distance from a card's top to where lines meet it, so cards in one row
 *  connect with a straight line whatever their heights. */
export const PORT_Y = 30
const CLEAR = 14
const TRACK = 8
const TRACKS = 4
const ARROW = 20

function crosses(points: Point[], box: Box, room: number): boolean {
  const left = box.x - room
  const right = box.x + box.width + room
  const top = box.y - room
  const bottom = box.y + box.height + room
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]
    const [bx, by] = points[i]
    if (
      Math.max(ax, bx) > left &&
      Math.min(ax, bx) < right &&
      Math.max(ay, by) > top &&
      Math.min(ay, by) < bottom
    )
      return true
  }
  return false
}

/** Cards in one column get their own vertical track, so lines from different
 *  cards do not merge. */
function tracks(ids: Iterable<string>, boxes: Map<string, Box>) {
  const columns = new Map<number, string[]>()
  for (const id of new Set(ids)) {
    const x = Math.round(boxes.get(id)!.x)
    columns.set(x, [...(columns.get(x) ?? []), id])
  }
  const track = new Map<string, number>()
  for (const column of columns.values())
    column
      .sort((a, b) => boxes.get(a)!.y - boxes.get(b)!.y)
      .forEach((id, index) => track.set(id, (index % TRACKS) * TRACK))
  return track
}

function rounded(points: Point[]): string {
  const [first, ...rest] = points
  let path = `M${first[0]},${first[1]}`
  rest.forEach(([x, y], index) => {
    const next = rest[index + 1]
    if (!next) {
      path += ` L${x},${y}`
      return
    }
    const [px, py] = points[index]
    const before = Math.abs(x - px) + Math.abs(y - py)
    const after = Math.abs(next[0] - x) + Math.abs(next[1] - y)
    const r = Math.min(10, before / 2, after / 2)
    path += ` L${x - Math.sign(x - px) * r},${y - Math.sign(y - py) * r}`
    path += ` Q${x},${y} ${x + Math.sign(next[0] - x) * r},${y + Math.sign(next[1] - y) * r}`
  })
  return path
}

const between = (a: number, b: number) => (a + b) / 2

/** routeEdges draws every connection around the cards. When the cards leave no
 *  free way, the shortest line is used, even if it passes behind one. */
export function routeEdges(
  boxes: Map<string, Box>,
  links: Link[],
): Map<string, Route> {
  const drawn = links.filter((l) => boxes.has(l.source) && boxes.has(l.target))
  const out = tracks(drawn.map((l) => l.source), boxes)
  const into = tracks(drawn.map((l) => l.target), boxes)
  const edges = Array.from(boxes.values()).flatMap(({ y, height }) => [
    { y: y - CLEAR, away: -1 },
    { y: y + height + CLEAR, away: 1 },
  ])
  const used: { y: number; from: number; to: number; ends: string[] }[] = []
  const routes = new Map<string, Route>()

  for (const { id, source, target } of drawn) {
    const a = boxes.get(source)!
    const b = boxes.get(target)!
    const sx = a.x + a.width
    const sy = a.y + PORT_Y
    const tx = b.x
    const ty = b.y + PORT_Y
    const x1 = sx + CLEAR + out.get(source)!
    const x2 = tx - ARROW - into.get(target)!
    const free = (points: Point[]) => {
      for (const [card, box] of boxes)
        if (crosses(points, box, card === source || card === target ? -1 : 4))
          return false
      return true
    }

    const ahead = tx - sx >= CLEAR + ARROW
    if (ahead && Math.abs(sy - ty) < 1) {
      const line: Point[] = [[sx, sy], [tx, ty]]
      if (free(line)) {
        routes.set(id, { path: rounded(line), label: [between(sx, tx), sy] })
        continue
      }
    }
    const turn = Math.min(x1, tx - ARROW)
    const bend: Point[] = [[sx, sy], [turn, sy], [turn, ty], [tx, ty]]
    if (ahead && Math.abs(sy - ty) >= 1 && free(bend)) {
      routes.set(id, { path: rounded(bend), label: [between(turn, tx), ty] })
      continue
    }

    // Straight ahead first, then down into the target: lines that end in one
    // card meet there.
    const late: Point[] = [[sx, sy], [x2, sy], [x2, ty], [tx, ty]]
    if (ahead && x2 > x1 && free(late)) {
      const label: Point = [x2 - Math.min(72, (x2 - sx) / 2), sy]
      routes.set(id, { path: rounded(late), label })
      continue
    }

    const from = Math.min(x1, x2)
    const to = Math.max(x1, x2)
    const around = (y: number): Point[] => [
      [sx, sy], [x1, sy], [x1, y], [x2, y], [x2, ty], [tx, ty],
    ]
    // Of equally short ways, the one nearest the target: it keeps the line and
    // its condition away from cards they do not belong to.
    const cost = (y: number) => Math.abs(sy - y) + 1.01 * Math.abs(ty - y)
    let chosen: number | undefined
    for (const edge of [...edges].sort((p, q) => cost(p.y) - cost(q.y))) {
      for (let step = 0; step < TRACKS && chosen === undefined; step++) {
        const y = edge.y + edge.away * step * TRACK
        const taken = used.some(
          (u) =>
            !u.ends.includes(`from ${source}`) &&
            !u.ends.includes(`to ${target}`) &&
            Math.abs(u.y - y) < TRACK &&
            u.from < to &&
            u.to > from,
        )
        if (!taken && free(around(y))) chosen = y
      }
      if (chosen !== undefined) break
    }
    if (chosen === undefined) {
      const line = ahead ? bend : around(between(sy, ty))
      const [p, q] = [line[2], line[3]]
      routes.set(id, {
        path: rounded(line),
        label: [between(p[0], q[0]), between(p[1], q[1])],
      })
      continue
    }
    used.push({ y: chosen, from, to, ends: [`from ${source}`, `to ${target}`] })
    // Near the target: lines that share a start separate there.
    const inward = Math.min(48, Math.abs(x2 - x1) / 2)
    routes.set(id, {
      path: rounded(around(chosen)),
      label: [x2 + Math.sign(x1 - x2) * inward, chosen],
    })
  }
  return routes
}

/** impliedEdges finds connections that add no order of their own: the target
 *  already waits for the source through other steps. They only hand over data. */
export function impliedEdges(links: Link[]): Set<string> {
  const next = new Map<string, string[]>()
  for (const { source, target } of links)
    next.set(source, [...(next.get(source) ?? []), target])
  const implied = new Set<string>()
  for (const { id, source, target } of links) {
    const queue = (next.get(source) ?? []).filter((step) => step !== target)
    const seen = new Set([source, ...queue])
    for (const step of queue)
      for (const following of next.get(step) ?? [])
        if (!seen.has(following)) {
          seen.add(following)
          queue.push(following)
        }
    if (seen.has(target)) implied.add(id)
  }
  return implied
}
