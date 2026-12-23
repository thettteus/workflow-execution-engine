import type { Audit } from '../core/audit'
import { duration, exactMoney, foldRest, percent, tally } from '../core/chartData'
import { workflowLabel } from '../core/labels'
import { computeMetrics } from '../core/metrics'
import { nodeKind } from '../core/model'
import { Donut } from './charts'

const count = new Intl.NumberFormat()
const maxSteps = 6

function stepTime(ms: number | undefined): string {
  if (ms == null) return '—'
  return ms < 1000 ? `${ms}ms` : duration(ms)
}

// MetricsPanel is a run's Metrics tab (REQ-UI-05/12, REQ-METRIC-01/02): what
// the run cost, where its time went and how clean it was, then every step.
// Everything is derived from the Audit response alone (core/metrics.ts), so
// there is no second source of truth (PRIN-02).
export function MetricsPanel({ audit }: { audit: Audit | null }) {
  if (!audit)
    return <p className="token-muted">Metrics appear here once a run starts.</p>

  const m = computeMetrics(audit)
  const tools = new Set(
    audit.workflow.nodes
      .filter((node) => nodeKind(node) === 'tool')
      .map((node) => node.id),
  )
  const costs = foldRest(
    tally(m.nodes.map((n) => [workflowLabel(n.nodeId), n.costUsd])),
    4,
    'Other steps',
  )
  const timed = m.nodes
    .filter((n) => n.durationMs != null)
    .sort((a, b) => b.durationMs! - a.durationMs!)
  const slowest = timed.slice(0, maxSteps)
  const asksApproval = audit.events.some((e) => e.type === 'ApprovalRequested')
  const checks = [
    ['Retries', m.retries],
    ['Outputs in the wrong format', m.contractViolations],
    ['Failed steps', m.failures],
  ] as const

  return (
    <div className="run-metrics">
      <dl className="run-cells" data-row="figures">
        <Figure name="AI cost" value={exactMoney(m.totalCostUsd)} />
        <Figure
          name="Time"
          value={m.durationMs == null ? '—' : stepTime(m.durationMs)}
          note={m.durationMs == null ? 'Shown when the run finishes' : undefined}
        />
        <Figure name="Tokens" value={count.format(m.totalTokens)} />
        <Figure
          name="Reused from cache"
          value={percent(m.cacheHitRate)}
          note={
            m.cacheHits > 0
              ? `${m.cacheHits} of ${m.cacheHits + m.cacheMisses} results, saving ${exactMoney(m.savedCostUsd)} and ${count.format(m.savedTokens)} tokens`
              : 'Every result was produced in this run'
          }
        />
      </dl>

      <div className="run-cells" data-row="detail">
        <section aria-labelledby="metrics-cost-title">
          <h3 id="metrics-cost-title">AI cost by step</h3>
          {costs.length > 0 ? (
            <Donut parts={costs} format={exactMoney} />
          ) : (
            <p>No AI step has cost anything in this run.</p>
          )}
        </section>
        <section aria-labelledby="metrics-time-title">
          <h3 id="metrics-time-title">
            {timed.length > maxSteps ? 'Slowest steps' : 'Time by step'}
          </h3>
          {slowest.length > 0 ? (
            <>
              <p className="run-key">
                <i data-kind="ai" /> AI
                <i data-kind="tool" /> Tool
                {asksApproval && ', including any wait for approval'}
              </p>
              <ul className="step-bars">
                {slowest.map((n) => (
                  <li key={n.nodeId}>
                    <span title={n.nodeId}>{workflowLabel(n.nodeId)}</span>
                    <span className="step-bar">
                      <i
                        data-kind={tools.has(n.nodeId) ? 'tool' : 'ai'}
                        style={{
                          width: `${(n.durationMs! / Math.max(slowest[0].durationMs!, 1)) * 100}%`,
                        }}
                      />
                    </span>
                    <strong>{stepTime(n.durationMs)}</strong>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>No step has finished yet.</p>
          )}
        </section>
        <section aria-labelledby="metrics-checks-title">
          <h3 id="metrics-checks-title">Problems along the way</h3>
          <dl className="run-checks">
            {checks.map(([name, value]) => (
              <div key={name} data-problem={value > 0}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {checks.every(([, value]) => value === 0) && (
            <p>No step had to be repeated.</p>
          )}
        </section>
      </div>

      <details open>
        <summary>All steps</summary>
        <div className="run-steps">
          <table>
            <thead>
              <tr>
                <th scope="col">Step</th>
                <th scope="col">Result</th>
                <th scope="col">AI cost</th>
                <th scope="col">Tokens</th>
                <th scope="col">Time</th>
                <th scope="col">Retries</th>
                <th scope="col" title="Outputs that did not match the step’s format">
                  Wrong format
                </th>
                <th scope="col" title="Accepted without a format error">
                  First try
                </th>
                <th scope="col" title="Later steps that read this step’s output">
                  Used by
                </th>
              </tr>
            </thead>
            <tbody>
              {m.nodes.map((n) => (
                <tr key={n.nodeId}>
                  <th scope="row">
                    {n.nodeId}
                    {n.cached && <small> from cache</small>}
                  </th>
                  <td>{workflowLabel(n.state)}</td>
                  <td>{tools.has(n.nodeId) ? '—' : exactMoney(n.costUsd)}</td>
                  <td>{tools.has(n.nodeId) ? '—' : count.format(n.tokens)}</td>
                  <td>{stepTime(n.durationMs)}</td>
                  <td>{n.retries}</td>
                  <td>{n.contractViolations}</td>
                  <td>{n.firstPassAccepted ? 'Yes' : '—'}</td>
                  <td>
                    {n.downstreamConsumers}{' '}
                    {n.downstreamConsumers === 1 ? 'step' : 'steps'}
                  </td>
                </tr>
              ))}
              {m.nodes.length === 0 && (
                <tr>
                  <td colSpan={9}>No step has started yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

function Figure({
  name,
  value,
  note,
}: {
  name: string
  value: string
  note?: string
}) {
  return (
    <div>
      <dt>{name}</dt>
      <dd className="run-figure">{value}</dd>
      {note && <dd>{note}</dd>}
    </div>
  )
}
