import type { LiveState } from './live'

/** The limit a run stopped at. */
export interface LimitStop {
  dimension: 'cost' | 'tokens' | 'duration'
  /** In US dollars, tokens or milliseconds. */
  spent: number
  limit: number
  /** Enough to go on: twice the limit, and well above what is spent. */
  next: number
}

/** The limits a person raises for one run, by the names the server gives them. */
export interface RaisedLimits {
  maxCostUsd?: number
  maxTokens?: number
  maxDurationMs?: number
}

const keys = {
  cost: ['spentCostUsd', 'maxCostUsd'],
  tokens: ['spentTokens', 'maxTokens'],
  duration: ['elapsedMs', 'maxDurationMs'],
} as const

const num = (value: unknown) => (typeof value === 'number' ? value : 0)

/** The limit that stopped a run, until the run goes on. */
export function limitStop(live: LiveState): LimitStop | undefined {
  if (live.state !== 'failed') return undefined
  const marks = live.events.filter((e) =>
    ['BudgetExceeded', 'BudgetRaised', 'ExecutionFinished'].includes(e.type),
  )
  // A run can go on more than once: only its last stretch counts.
  if (marks.at(-1)?.type === 'ExecutionFinished') marks.pop()
  const { type, payload = {} } = marks.at(-1) ?? {}
  const dimension = payload.dimension as LimitStop['dimension']
  if (type !== 'BudgetExceeded' || !(dimension in keys)) return undefined
  const [spentKey, limitKey] = keys[dimension]
  const limit = num(payload[limitKey])
  // Steps that were running then went on, and spent more.
  const spent = Math.max(
    num(payload[spentKey]),
    { cost: live.totalCostUsd, tokens: live.totalTokens, duration: 0 }[dimension],
  )
  return { dimension, spent, limit, next: rounded(Math.max(limit * 2, spent * 1.5)) }
}

/** The first two digits, rounded up. */
function rounded(value: number) {
  const unit = 10 ** (Math.floor(Math.log10(value)) - 1)
  return Number((Math.ceil(value / unit - 1e-9) * unit).toPrecision(2))
}

/** The limits a person raised while this run was stopped. */
export const raisedLimits = (live: LiveState): RaisedLimits =>
  Object.assign({}, ...live.events.filter((e) => e.type === 'BudgetRaised').map((e) => e.payload))

/** Only money has fractions: the server counts tokens and milliseconds whole. */
export const raise = ({ dimension }: LimitStop, to: number): RaisedLimits => ({
  [keys[dimension][1]]: dimension === 'cost' ? to : Math.ceil(to),
})

/** An amount of what a limit counts. */
export function amount(dimension: LimitStop['dimension'], value: number): string {
  switch (dimension) {
    case 'cost':
      return `$${value.toFixed(value < 0.1 ? 4 : 2)}`
    case 'tokens':
      return `${value.toLocaleString('en-US')} tokens`
    case 'duration':
      return `${Math.round(value / 1000)}s`
  }
}

/** Which limit the run crossed, and by how much. */
export function limitMessage({ dimension, spent, limit }: LimitStop): string {
  const did = { cost: 'spent', tokens: 'used', duration: 'took' }[dimension]
  return `This run ${did} ${amount(dimension, spent)}, and its limit is ${amount(dimension, limit)}. The steps that finished are kept.`
}
