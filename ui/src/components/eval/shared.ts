import { type EvalRow } from '../../liveClient'

export const pct = (n: number) => `${Math.round(n * 100)}%`
export const usd = (n: number) => (n === 0 ? 'free' : `$${n.toFixed(4)}`)
export const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})
export const when = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : dateTime.format(date)
}
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** modelName shows "local-mlx:mlx-community/Qwen3-4B-4bit" as "Qwen3-4B-4bit". */
export function modelName(ref: string): string {
  const model = ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref
  return model.split('/').pop() || ref
}

export function modelVersionDate(ref: string): string | null {
  return /-(\d{4}-\d{2}-\d{2})$/.exec(modelName(ref))?.[1] ?? null
}

export function modelShortName(ref: string): string {
  const name = modelName(ref)
  return name.replace(/-\d{4}-\d{2}-\d{2}$/, '')
}

function modelFamily(ref: string): string {
  const name = modelName(ref)
  const gpt = /^gpt-(\d+)/i.exec(name)
  if (gpt) return `GPT-${gpt[1]}`
  if (/^o\d/i.test(name)) return 'o-series'
  return 'Other models'
}

export function groupEvaluationModels(models: string[]) {
  const grouped = new Map<string, string[]>()
  for (const model of models) {
    const family = modelFamily(model)
    grouped.set(family, [...(grouped.get(family) ?? []), model])
  }
  return [...grouped.entries()]
    .sort(([left], [right]) => {
      const leftNumber = /^GPT-(\d+)$/.exec(left)?.[1]
      const rightNumber = /^GPT-(\d+)$/.exec(right)?.[1]
      if (leftNumber && rightNumber)
        return Number(leftNumber) - Number(rightNumber)
      if (leftNumber) return -1
      if (rightNumber) return 1
      if (left === 'o-series') return -1
      if (right === 'o-series') return 1
      return left.localeCompare(right)
    })
    .map(
      ([label, entries]) =>
        [
          label,
          entries.sort((left, right) =>
            modelShortName(left).localeCompare(
              modelShortName(right),
              undefined,
              {
                numeric: true,
              },
            ),
          ),
        ] as const,
    )
}

// The reference, under any provider that serves the same model, is not a candidate.
export const modelOf = (ref: string) => ref.slice(ref.indexOf(':') + 1)

export const providerOf = (ref: string) =>
  ref.startsWith('local-') ? 'local' : ref.split(':')[0]

export const answer = (vs?: unknown[]) =>
  vs && vs.length > 0
    ? vs.map((v) => (v == null ? 'no answer' : String(v))).join(' · ')
    : 'no answer'

/** The same answer as a person would write it: "Request changes". */
export const answerWords = (vs?: unknown[]) => {
  const label = vs?.length === 1 ? verdictLabel(vs[0]) : undefined
  return label ? verdicts[label].name : answer(vs)
}

/** A model's answer in a few words. Older reports recorded only the match. */
export const shortAnswer = (r: EvalRow) =>
  r.status === 'error'
    ? 'Call failed'
    : r.status !== 'passed'
      ? 'Invalid output'
      : r.values
        ? answerWords(r.values)
        : r.agree
          ? 'Same answer'
          : 'Different answer'

export const candidateOf = (r: EvalRow) => `${r.provider}:${r.model}`

export type VerdictLabel = 'A' | 'B' | 'C'

/** The verdicts of a review, by the labels a saved verdict uses. */
export const verdicts: Record<VerdictLabel, { name: string; does: string }> = {
  A: { name: 'Approve', does: 'approve' },
  B: { name: 'Comment', does: 'comment' },
  C: { name: 'Request changes', does: 'request changes' },
}

export function verdictLabel(value: unknown): VerdictLabel | undefined {
  const normalized = String(value ?? '').toLowerCase().replace('_', '-')
  if (normalized === 'a' || normalized === 'approve') return 'A'
  if (normalized === 'b' || normalized === 'comment') return 'B'
  if (normalized === 'c' || normalized === 'request-changes') return 'C'
  return undefined
}

/** caseLabel names a case by its run's first text input: a pull request URL as owner/repo#N. */
export function caseLabel(
  inputs?: Record<string, unknown> | null,
): { text: string; href?: string } | null {
  for (const v of Object.values(inputs ?? {})) {
    if (typeof v !== 'string') continue
    const pr = v.match(
      /^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/pulls?\/(\d+)/,
    )
    if (pr)
      return {
        text: `${pr[1]}/${pr[2]}#${pr[3]}`,
        href: `https://github.com/${pr[1]}/${pr[2]}/pull/${pr[3]}`,
      }
    return { text: v.length > 60 ? `${v.slice(0, 57)}…` : v }
  }
  return null
}

type CaseSource = { kind: 'PR' | 'Issue' | 'Branch' | 'Commit' | 'URL'; label: string; href: string }

export function caseSource(inputs?: Record<string, unknown> | null): CaseSource | null {
  for (const value of Object.values(inputs ?? {})) {
    if (typeof value !== 'string' || !/^https?:\/\//.test(value)) continue
    const pr = value.match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/pulls?\/(\d+)/)
    if (pr) return { kind: 'PR', label: `${pr[1]}/${pr[2]}#${pr[3]}`, href: `https://github.com/${pr[1]}/${pr[2]}/pull/${pr[3]}` }
    const issue = value.match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/issues\/(\d+)/)
    if (issue) return { kind: 'Issue', label: `${issue[1]}/${issue[2]}#${issue[3]}`, href: `https://github.com/${issue[1]}/${issue[2]}/issues/${issue[3]}` }
    const branch = value.match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/tree\/(.+)$/)
    if (branch) return { kind: 'Branch', label: `${branch[1]}/${branch[2]}:${branch[3]}`, href: `https://github.com/${branch[1]}/${branch[2]}/tree/${branch[3]}` }
    const commit = value.match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/commits?\/([^/]+)/)
    if (commit) return { kind: 'Commit', label: `${commit[1]}/${commit[2]}@${commit[3].slice(0, 8)}`, href: `https://github.com/${commit[1]}/${commit[2]}/commit/${commit[3]}` }
    return { kind: 'URL', label: value.length > 56 ? `${value.slice(0, 53)}…` : value, href: value }
  }
  return null
}

export async function copyText(value: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
  await navigator.clipboard.writeText(value)
}

// Proof checklist targets: enough recorded inputs, and enough human verdicts on disagreements.
export const MIN_REFERENCE_CASES = 15
// core/eval.DefaultMinAgreement, for reports that recorded no threshold.
export const DEFAULT_MIN_AGREEMENT = 0.8
export const MIN_DISAGREEMENTS_REVIEWED = 3

export const needsVerdict = (r: EvalRow) => r.status !== 'passed' || !r.agree

export const groups = [
  { id: 'needs-review', label: 'Needs review' },
  { id: 'differ', label: 'Different answer' },
  { id: 'invalid', label: 'Failed or invalid' },
  { id: 'reviewed', label: 'Reviewed' },
  { id: 'all', label: 'All' },
] as const
export type Group = (typeof groups)[number]['id']

export function inGroup(r: EvalRow, g: Group, reviewed: boolean): boolean {
  if (g === 'needs-review') return !reviewed && needsVerdict(r)
  if (g === 'differ') return r.status === 'passed' && !r.agree
  if (g === 'invalid') return r.status !== 'passed'
  if (g === 'reviewed') return reviewed
  return true
}

/** Opens one case, or the first, and brings it into view. */
export function openCase(executionId?: string) {
  const card = document.querySelector<HTMLDetailsElement>(
    executionId
      ? `.eval-case-list details[data-case="${CSS.escape(executionId)}"]`
      : '.eval-case-list details',
  )
  if (!card) return
  card.open = true
  card.querySelector('summary')?.focus({ preventScroll: true })
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  card.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}

export type View =
  | { kind: 'list' }
  | { kind: 'new' }
  | { kind: 'report'; id: string }
  | { kind: 'job'; id: string }
