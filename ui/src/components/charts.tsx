import { useState, type CSSProperties, type ReactNode } from 'react'
import { layoutFlow, sum, type FlowLink } from '../core/chartData'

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

/** Follows an amount from its sources to its outcomes. The width of a ribbon is
 *  its share, its color is the outcome, and pointing at a node keeps only its
 *  own ribbons lit. */
export function Flow({
  label,
  sources,
  outcomes,
  links,
  active,
  format,
}: {
  label: string
  sources: FlowNode[]
  outcomes: FlowNode[]
  /** In the order of the outcomes, so a source reads the same way down. */
  links: FlowLink[]
  /** Source that stays lit when nothing is pointed at. */
  active?: string
  format: (value: number) => string
}) {
  const [pointed, setPointed] = useState<string>()
  const { nodes, ribbons } = layoutFlow([sources, outcomes], links, flowHeight)
  const lit = pointed ?? active
  const tone = new Map(outcomes.map((node) => [node.id, node.tone]))
  /** Where one outcome ends and the next starts on a source's own bar. */
  const parts = (node: FlowNode) => {
    const upTo = (tones: (FlowNode['tone'] | undefined)[]) =>
      `${(sum(
        links.filter(({ from, to }) => from === node.id && tones.includes(tone.get(to))),
        ({ value }) => value,
      ) / node.value) * 100}%`
    return { '--ok': upTo(['ok']), '--not-failed': upTo(['ok', undefined]) }
  }
  const draw = (node: FlowNode, side: 'source' | 'outcome') => {
    const place = nodes.get(node.id)!
    const text =
      side === 'source' ? (
        <>
          {node.label} <strong>{format(node.value)}</strong>
        </>
      ) : (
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
        data-side={side}
        data-tone={node.tone}
        style={
          {
            top: place.top,
            height: Math.max(place.height, 3),
            ...(side === 'source' && parts(node)),
          } as CSSProperties
        }
      >
        {node.onSelect ? (
          <button
            type="button"
            aria-pressed={node.selected}
            title={node.selected ? 'Show every workflow' : `Show only ${node.label}`}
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
  }
  return (
    <div className="flow" role="group" aria-label={label} style={{ height: flowHeight }}>
      <svg
        className="flow-ribbons"
        viewBox={`0 0 100 ${flowHeight}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {ribbons.map(({ from, to, path }) => (
          <path
            key={`${from} ${to}`}
            d={path}
            data-tone={tone.get(to)}
            data-dimmed={lit !== undefined && lit !== from && lit !== to}
          />
        ))}
      </svg>
      {sources.map((node) => draw(node, 'source'))}
      {outcomes.map((node) => draw(node, 'outcome'))}
    </div>
  )
}

/** Amounts side by side on one line each, as given: rank them first. */
export function Bars({
  rows,
  labelledBy,
}: {
  rows: {
    label: string
    amount: number
    value: string
    kind?: string
    title?: string
  }[]
  labelledBy?: string
}) {
  const largest = Math.max(...rows.map(({ amount }) => amount), 1e-9)
  return (
    <ul className="step-bars" aria-labelledby={labelledBy}>
      {rows.map(({ label, amount, value, kind, title }) => (
        <li key={title ?? label}>
          <span title={title ?? label}>{label}</span>
          <span className="step-bar">
            <i data-kind={kind} style={{ width: `${(amount / largest) * 100}%` }} />
          </span>
          <strong>{value}</strong>
        </li>
      ))}
    </ul>
  )
}

export function Legend({
  rows,
}: {
  rows: { label: string; value: ReactNode; kind?: string }[]
}) {
  return (
    <ul className="chart-legend">
      {rows.map(({ label, value, kind }) => (
        <li key={label}>
          <i data-kind={kind} aria-hidden="true" />
          <span title={label}>{label}</span>
          <strong>{value}</strong>
        </li>
      ))}
    </ul>
  )
}
