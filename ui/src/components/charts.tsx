import { useId, useState, type ReactNode } from 'react'
import { layoutFlow, percent, sum, type FlowLink } from '../core/chartData'

export interface FlowNode {
  id: string
  label: string
  value: number
  tone?: 'ok' | 'fail'
  /** Set when choosing the node narrows the page to it. */
  onSelect?: () => void
  selected?: boolean
}

const flowHeight = 264

/** Follows an amount through up to four columns. The width of a ribbon is its
 *  share, and pointing at a node keeps only its own path lit. */
export function Flow({
  label,
  columns,
  links,
  active,
  format,
}: {
  label: string
  columns: FlowNode[][]
  links: FlowLink[]
  /** Key of the path that stays lit when nothing is pointed at. */
  active?: string
  format: (value: number) => string
}) {
  const gradient = useId()
  const [pointed, setPointed] = useState<string>()
  const { nodes, ribbons } = layoutFlow(columns, links, flowHeight)
  const lit = pointed ?? active
  const tone = new Map(columns.flat().map((node) => [node.id, node.tone]))
  const column = new Map(
    columns.flatMap((column, index) => column.map(({ id }) => [id, index])),
  )
  return (
    <div
      className="flow"
      role="group"
      aria-label={label}
      style={{ height: flowHeight }}
    >
      {columns.slice(1).map((_, gap) => (
        <svg
          key={gap}
          className="flow-ribbons"
          data-gap={gap}
          viewBox={`0 0 100 ${flowHeight}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            {(['none', 'ok', 'fail'] as const).map((end) => (
              <linearGradient key={end} id={`${gradient}-${gap}-${end}`}>
                <stop
                  offset="0"
                  data-tone={end === 'fail' && gap === 2 ? 'fail' : 'none'}
                />
                <stop offset="1" data-tone={end} />
              </linearGradient>
            ))}
          </defs>
          {ribbons
            .filter(({ from }) => column.get(from) === gap)
            .map(({ from, to, key, path }) => (
              <path
                key={`${from} ${to} ${key}`}
                d={path}
                fill={`url(#${gradient}-${gap}-${tone.get(to) ?? 'none'})`}
                data-dimmed={
                  lit !== undefined && ![from, to, key].includes(lit)
                }
              />
            ))}
        </svg>
      ))}
      {columns.map((column, index) =>
        column.map((node) => {
          const place = nodes.get(node.id)!
          const text = (
            <>
              <strong>{format(node.value)}</strong> {node.label}
            </>
          )
          const light = {
            onPointerEnter: () => setPointed(node.id),
            onPointerLeave: () => setPointed(undefined),
            onFocus: () => setPointed(node.id),
            onBlur: () => setPointed(undefined),
          }
          return (
            <div
              key={node.id}
              className="flow-node"
              data-column={index}
              data-tone={node.tone}
              style={{ top: place.top, height: Math.max(place.height, 2) }}
            >
              {node.onSelect ? (
                <button
                  type="button"
                  aria-pressed={node.selected}
                  title={
                    node.selected
                      ? 'Show every workflow'
                      : `Show only ${node.label}`
                  }
                  onClick={node.onSelect}
                  {...light}
                >
                  {text}
                </button>
              ) : (
                <span title={node.label} {...light}>
                  {text}
                </span>
              )}
            </div>
          )
        }),
      )}
    </div>
  )
}

/** Shares of one total. Every part is an AI step, so the parts share one hue,
 *  strongest first, and the legend carries names and values. */
export function Donut({
  parts,
  format,
}: {
  parts: [string, number][]
  format: (value: number) => string
}) {
  const total = sum(parts, ([, value]) => value)
  return (
    <div className="donut">
      <div className="donut-ring" aria-hidden="true">
        <svg viewBox="0 0 42 42">
          {parts.map(([label, value], index) => {
            const share = (value / total) * 100
            const before = sum(parts.slice(0, index), ([, own]) => own)
            const gap = parts.length > 1 ? 0.9 : 0
            return (
              <circle
                key={label}
                cx="21"
                cy="21"
                r="17"
                pathLength="100"
                data-part={index}
                strokeDasharray={`${Math.max(share - gap, 0.4)} 100`}
                strokeDashoffset={(-before / total) * 100}
              />
            )
          })}
        </svg>
        <p>
          <strong>{percent(parts[0][1] / total)}</strong>
          <span>{parts[0][0]}</span>
        </p>
      </div>
      <Legend
        rows={parts.map(([label, value], index) => ({
          label,
          value: format(value),
          part: index,
        }))}
      />
    </div>
  )
}

export function Legend({
  rows,
  labelledBy,
}: {
  labelledBy?: string
  rows: { label: string; value: ReactNode; part?: number; kind?: string }[]
}) {
  return (
    <ul className="chart-legend" aria-labelledby={labelledBy}>
      {rows.map(({ label, value, part, kind }) => (
        <li key={label}>
          <i data-part={part} data-kind={kind} aria-hidden="true" />
          <span title={label}>{label}</span>
          <strong>{value}</strong>
        </li>
      ))}
    </ul>
  )
}
