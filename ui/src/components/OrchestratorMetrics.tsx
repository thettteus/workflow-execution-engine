import type { ExecutionSummary } from '../core/audit'

const integer = new Intl.NumberFormat()
const usd = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 4,
})
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const shortDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
})

export function OrchestratorMetrics({
  runs,
  loading,
  error,
}: {
  runs: ExecutionSummary[]
  loading: boolean
  error: string | null
}) {
  if (error)
    return (
      <p className="orchestrator-empty">
        Run metrics are unavailable. Refresh from Recent runs to try again.
      </p>
    )
  if (loading)
    return (
      <p className="orchestrator-empty" role="status">
        Loading run metrics…
      </p>
    )

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today)
    date.setDate(today.getDate() - 6 + index)
    return { date, total: 0 }
  })
  let running = 0
  let awaiting = 0
  let successful = 0
  let tokens = 0
  let cost = 0
  for (const run of runs) {
    if (run.state === 'running') running++
    if (run.state === 'paused') awaiting++
    const started = Date.parse(run.startedAt ?? '')
    const index = days.findLastIndex(({ date }) => started >= date.getTime())
    if (index === -1) continue
    days[index].total++
    if (run.state === 'succeeded' || run.state === 'completed') successful++
    tokens += run.spentTokens
    cost += run.spentCostUsd
  }
  const count = days.reduce((sum, day) => sum + day.total, 0)
  const peak = Math.max(1, ...days.map((day) => day.total))

  return (
    <div className="orchestrator-metrics">
      <dl className="orchestrator-live-metrics" aria-label="Current runs">
        <div>
          <dt>Running now</dt>
          <dd data-active={running > 0}>{integer.format(running)}</dd>
        </div>
        <div>
          <dt>Awaiting approval</dt>
          <dd data-active={awaiting > 0}>{integer.format(awaiting)}</dd>
        </div>
      </dl>
      <div className="orchestrator-metric-heading">
        <h3>Runs started</h3>
        <span>{shortDate.formatRange(days[0].date, today)}</span>
      </div>
      {count > 0 ? (
        <ol className="orchestrator-chart" aria-label="Runs started per day">
          {days.map(({ date, total }) => {
            const label = weekday.format(date)
            return (
              <li
                key={date.getTime()}
                title={`${shortDate.format(date)} · ${total} ${total === 1 ? 'run' : 'runs'} started`}
              >
                <span className="orchestrator-chart-track">
                  <span
                    className="orchestrator-chart-bar"
                    data-today={date.getTime() === today.getTime()}
                    style={{ height: `${(total / peak) * 100}%` }}
                    aria-hidden="true"
                  />
                </span>
                <span className="orchestrator-chart-label">
                  {label} <strong>{integer.format(total)}</strong>
                </span>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="orchestrator-metrics-empty">
          No runs in the last seven days.
        </p>
      )}
      <dl
        className="orchestrator-period-metrics"
        aria-label="Totals for the last seven days"
      >
        <div>
          <dt>Started</dt>
          <dd>{integer.format(count)}</dd>
        </div>
        <div>
          <dt>Succeeded</dt>
          <dd>{integer.format(successful)}</dd>
        </div>
        <div>
          <dt>Tokens</dt>
          <dd>{integer.format(tokens)}</dd>
        </div>
        <div>
          <dt>API spend</dt>
          <dd>{usd.format(cost)}</dd>
        </div>
      </dl>
    </div>
  )
}
