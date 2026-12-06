import validator from '@rjsf/validator-ajv8'
import type { RJSFSchema } from '@rjsf/utils'
import schema from './evaluation-report.schema.json'

export const evaluationReportSchema = schema
export const maxReportBytes = 4 * 1024 * 1024
export const decisionLabels = ['A', 'B', 'C'] as const
export type DecisionLabel = (typeof decisionLabels)[number]
export type DecisionBucket = DecisionLabel | 'unavailable'

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
})

// Whole percents: next to small denominators, decimals suggest precision the
// sample does not have.
const wholePercent = new Intl.NumberFormat('en', { maximumFractionDigits: 0 })

export function percent(value?: number) {
  return value === undefined ? '—' : `${wholePercent.format(value * 100)}%`
}

export function timing(ms?: number) {
  if (ms === undefined) return '—'
  return ms < 1000 ? `${number.format(ms)} ms` : `${number.format(ms / 1000)} s`
}

export function amount(value?: number) {
  return value === undefined ? '—' : usd.format(value)
}

export interface EvaluationModel {
  id: string
  name: string
  ref: string
  kind: 'rule' | 'base' | 'adapter' | 'reference'
  adapterDigest?: string
}

export interface EvaluationResult {
  modelId: string
  status: 'ok' | 'invalid' | 'timeout' | 'error' | 'skipped'
  label?: DecisionLabel
  latencyMs?: number
  costUsd?: number
  tokens?: number
  score?: number
  detail?: string
}

export interface EvaluationCase {
  id: string
  group: string
  cohort: string
  expected: DecisionLabel
  finding?: string
  diffHunk?: string
  annotation?: {
    source: 'human' | 'fixture' | 'reviewed-teacher'
    reason: string
  }
  trace?: {
    executionId: string
    nodeId: string
    attempt?: number
    artifactSha256?: string
  }
  results: EvaluationResult[]
}

export interface EvaluationReport {
  schemaVersion: 1
  experimentId: string
  task: string
  rubricVersion: string
  source: 'recorded' | 'fixture' | 'mixed'
  cacheMode?: 'off' | 'on' | 'mixed'
  hardware?: string
  models: EvaluationModel[]
  cases: EvaluationCase[]
  dataset?: {
    id: string
    digest: string
    splits: { train: number; validation: number; test: number }
    groupOverlap?: number
    duplicateInputs?: number
    excluded?: number
    testFrozen?: boolean
  }
  training?: {
    modelId: string
    trainer?: string
    wallTimeMs?: number
    peakMemoryBytes?: number
    costUsd?: number
    checkpointStep?: number
    checkpointReason?: string
    samples: { step: number; trainLoss?: number; validationLoss?: number }[]
  }
  routing?: {
    candidateId: string
    fallbackId: string
    scoreKind: 'raw' | 'calibrated'
    validationThreshold?: number
  }
}

export function parseEvaluationReport(text: string): EvaluationReport {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('The file is not valid JSON.')
  }
  const check = validator.rawValidation<{
    instancePath: string
    message?: string
  }>(schema as RJSFSchema, data)
  if (check.validationError)
    throw new Error('Could not check the report schema.')
  const issue = check.errors?.[0]
  if (issue)
    throw new Error(
      `Invalid report at ${issue.instancePath || '/'}: ${issue.message ?? 'unexpected value'}.`,
    )

  const report = data as EvaluationReport
  const ids = new Set(report.models.map(({ id }) => id))
  if (ids.size !== report.models.length)
    throw new Error('Model IDs must be unique.')
  if (new Set(report.cases.map(({ id }) => id)).size !== report.cases.length) {
    throw new Error('Case IDs must be unique.')
  }
  for (const row of report.cases) {
    const results = row.results.map(({ modelId }) => modelId)
    if (
      new Set(results).size !== results.length ||
      results.some((id) => !ids.has(id))
    ) {
      throw new Error(
        `Case "${row.id}" must reference each known model at most once.`,
      )
    }
  }
  if (report.training && !ids.has(report.training.modelId)) {
    throw new Error('Training must reference a model in this report.')
  }
  if (
    report.training &&
    new Set(report.training.samples.map(({ step }) => step)).size !==
      report.training.samples.length
  ) {
    throw new Error('Training step numbers must be unique.')
  }
  const policy = report.routing
  if (
    policy &&
    (!ids.has(policy.candidateId) ||
      !ids.has(policy.fallbackId) ||
      policy.candidateId === policy.fallbackId)
  ) {
    throw new Error(
      'Routing must reference two different models in this report.',
    )
  }
  return report
}

export function resultFor(row: EvaluationCase, modelId: string) {
  return row.results.find((result) => result.modelId === modelId)
}

export function bucket(result: EvaluationResult | undefined): DecisionBucket {
  return result?.status === 'ok' && result.label ? result.label : 'unavailable'
}

function measured(result: EvaluationResult | undefined) {
  return result !== undefined && result.status !== 'skipped'
}

export function pairedOutcome(
  row: EvaluationCase,
  base: string,
  candidate: string,
) {
  const before = resultFor(row, base)
  const after = resultFor(row, candidate)
  if (!measured(before) || !measured(after)) return 'unpaired'
  const beforeCorrect = bucket(before) === row.expected
  const afterCorrect = bucket(after) === row.expected
  if (beforeCorrect === afterCorrect)
    return beforeCorrect ? 'both correct' : 'both wrong'
  return afterCorrect ? 'improved' : 'regressed'
}

function quantile(sorted: number[], fraction: number) {
  return sorted.length > 0
    ? sorted[Math.ceil(sorted.length * fraction) - 1]
    : undefined
}

export function scoreModel(rows: EvaluationCase[], modelId: string) {
  const matrix = Object.fromEntries(
    decisionLabels.map((label) => [
      label,
      { A: 0, B: 0, C: 0, unavailable: 0 },
    ]),
  ) as Record<DecisionLabel, Record<DecisionBucket, number>>
  let attempted = 0
  let failed = 0
  let costUsd = 0
  let priced = 0
  const latency: number[] = []
  for (const row of rows) {
    const result = resultFor(row, modelId)
    const prediction = bucket(result)
    matrix[row.expected][prediction]++
    if (measured(result)) {
      attempted++
      if (prediction === 'unavailable') failed++
    }
    if (result?.status !== 'skipped' && result?.latencyMs !== undefined)
      latency.push(result.latencyMs)
    if (result?.status !== 'skipped' && result?.costUsd !== undefined) {
      costUsd += result.costUsd
      priced++
    }
  }
  latency.sort((a, b) => a - b)
  const stats = decisionLabels.map((label) => {
    const actual = Object.values(matrix[label]).reduce(
      (sum, value) => sum + value,
      0,
    )
    const predicted = decisionLabels.reduce(
      (sum, expected) => sum + matrix[expected][label],
      0,
    )
    const correct = matrix[label][label]
    return {
      actual,
      correct,
      f1: (2 * correct) / Math.max(1, actual + predicted),
    }
  })
  const supported = stats.filter(({ actual }) => actual > 0)
  return {
    matrix,
    total: rows.length,
    attempted,
    failed,
    correct: stats.reduce((sum, stat) => sum + stat.correct, 0),
    actionable: stats[0],
    macroF1: supported.length
      ? supported.reduce((sum, stat) => sum + stat.f1, 0) / supported.length
      : undefined,
    latencyCount: latency.length,
    p50: quantile(latency, 0.5),
    p95: quantile(latency, 0.95),
    costUsd,
    priced,
  }
}

export function simulatePolicy(
  rows: EvaluationCase[],
  candidate: string,
  fallback: string,
  threshold: number,
) {
  let accepted = 0
  let mistakes = 0
  let missedActionable = 0
  let baselineCost = 0
  let policyCost = 0
  let completeCosts = true
  let scored = 0
  for (const row of rows) {
    const prediction = resultFor(row, candidate)
    const reference = resultFor(row, fallback)
    const label = bucket(prediction)
    if (label !== 'unavailable' && prediction?.score !== undefined) scored++
    const useCandidate =
      label !== 'unavailable' &&
      label !== 'C' &&
      prediction?.score !== undefined &&
      prediction.score >= threshold
    if (useCandidate) {
      accepted++
      if (label !== row.expected) mistakes++
      if (row.expected === 'A' && label !== 'A') missedActionable++
    }
    if (
      prediction?.costUsd === undefined ||
      prediction.status === 'skipped' ||
      reference?.costUsd === undefined ||
      reference.status === 'skipped'
    ) {
      completeCosts = false
    } else {
      baselineCost += reference.costUsd
      policyCost += prediction.costUsd + (useCandidate ? 0 : reference.costUsd)
    }
  }
  return {
    scored,
    accepted,
    mistakes,
    missedActionable,
    fallback: rows.length - accepted,
    risk: accepted ? mistakes / accepted : undefined,
    coverage: rows.length ? accepted / rows.length : 0,
    cost:
      completeCosts && rows.length
        ? { baseline: baselineCost, policy: policyCost }
        : undefined,
  }
}
