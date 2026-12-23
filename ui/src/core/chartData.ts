// Shared by the dashboards: number formats, small statistics, and the geometry
// of the flow chart. Plain functions, so they are tested without a browser.

const usd = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
})

export function sum<T>(items: T[], value: (item: T) => number) {
  return items.reduce((total, item) => total + value(item), 0)
}

export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Adds up values by label, largest first, leaving out what adds up to zero. */
export function tally(entries: [string, number][]) {
  const totals = new Map<string, number>()
  for (const [label, value] of entries)
    totals.set(label, (totals.get(label) ?? 0) + value)
  return [...totals]
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
}

/** Keeps the largest entries and adds up the rest in one last entry. */
export function foldRest(
  entries: [string, number][],
  max: number,
  other: string,
): [string, number][] {
  if (entries.length <= max) return entries
  return [
    ...entries.slice(0, max - 1),
    [other, sum(entries.slice(max - 1), ([, value]) => value)],
  ]
}

export function percent(share: number) {
  return `${Math.round(share * 100)}%`
}

export function money(value: number) {
  return value > 0 && value < 0.01 ? '< $0.01' : usd.format(value)
}

/** One run often costs less than a cent, so its own page keeps four decimals. */
export function exactMoney(value: number) {
  return value > 0 && value < 1 ? `$${value.toFixed(4)}` : usd.format(value)
}

export function duration(ms: number) {
  if (ms < 1000) return '< 1s'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export interface FlowLink {
  from: string
  to: string
  /** What the ribbon belongs to, so one path can be followed end to end. */
  key: string
  value: number
}

const minSlot = 22 // one line of label
const slotGap = 8

/** Places the nodes of each column and the ribbons between columns. Every
 *  column uses the same scale, and a small node still gets room for its label.
 *  Links leave and enter a node in the order they are given. */
export function layoutFlow(
  columns: { id: string; value: number }[][],
  links: FlowLink[],
  height: number,
) {
  const slot = (value: number, scale: number) => Math.max(value * scale, minSlot)
  const tall = (column: { value: number }[], scale: number) =>
    sum(column, ({ value }) => slot(value, scale)) +
    slotGap * (column.length - 1)
  let scale = 0
  let high = height / Math.max(sum(columns[0] ?? [], ({ value }) => value), 1e-9)
  for (let step = 0; step < 30; step++) {
    const middle = (scale + high) / 2
    if (columns.every((column) => tall(column, middle) <= height))
      scale = middle
    else high = middle
  }

  const nodes = new Map<string, { top: number; height: number; middle: number }>()
  for (const column of columns) {
    // A column sits level with what flows into it.
    const ids = new Set(column.map(({ id }) => id))
    const into = links.filter(({ to }) => ids.has(to))
    const weight = sum(into, ({ value }) => value)
    const level =
      weight > 0
        ? sum(into, ({ from, value }) => (nodes.get(from)?.middle ?? 0) * value) /
          weight
        : height / 2
    const size = tall(column, scale)
    let y = Math.min(Math.max(level - size / 2, 0), Math.max(height - size, 0))
    for (const { id, value } of column) {
      const room = slot(value, scale)
      const own = value * scale
      nodes.set(id, { top: y + (room - own) / 2, height: own, middle: y + room / 2 })
      y += room + slotGap
    }
  }

  const left = new Map<string, number>()
  const right = new Map<string, number>()
  const ribbons = links.flatMap((link) => {
    const from = nodes.get(link.from)
    const to = nodes.get(link.to)
    if (!from || !to || link.value <= 0) return []
    const width = link.value * scale
    const a = from.top + (right.get(link.from) ?? 0)
    const b = to.top + (left.get(link.to) ?? 0)
    right.set(link.from, (right.get(link.from) ?? 0) + width)
    left.set(link.to, (left.get(link.to) ?? 0) + width)
    // Horizontal units are percent of the space between two columns.
    const drawn = Math.max(width, 1.5) // the smallest share still shows
    const path = `M0 ${a}C50 ${a} 50 ${b} 100 ${b}V${b + drawn}C50 ${b + drawn} 50 ${a + drawn} 0 ${a + drawn}Z`
    return [{ ...link, path }]
  })
  return { nodes, ribbons }
}
