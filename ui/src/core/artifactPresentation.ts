import type { Audit, NodeRecord } from './audit'
import { contentText } from './audit'

export interface ReviewIssue {
  severity: string
  line?: number
  message: string
  file?: string
}

export interface ReviewResult {
  verdict: string
  score: number
  issues: ReviewIssue[]
}

export interface HTTPResult {
  status: number
  body: string
}

export interface GeneratedCodeResult {
  language: string
  path: string
  code: string
  summary: string
}

export interface RiskDimension {
  name: string
  score: number
  summary: string
}

export interface RiskFinding {
  severity: string
  area: string
  message: string
}

export interface RiskReport {
  risk: string
  score: number
  summary: string
  dimensions: RiskDimension[]
  findings: RiskFinding[]
  actions: string[]
}

export interface FolderEntry {
  name: string
  isDir: boolean
  size: number
}

/** What a file, command or git step returned, as the text a person reads. */
export interface TextResult {
  text: string
  /** Only for a command. */
  exitCode?: number
}

export function parsedJSON(record: NodeRecord | undefined): unknown {
  const text = contentText(record)
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** A listed folder, folders first, as file managers show it. */
export function folderListing(value: unknown): FolderEntry[] | undefined {
  if (!isObject(value) || !Array.isArray(value.entries)) return undefined
  if (!value.entries.every(isFolderEntry)) return undefined
  return value.entries.toSorted((a, b) => Number(b.isDir) - Number(a.isDir))
}

export function folderSummary(entries: FolderEntry[]): string {
  const folders = entries.filter((entry) => entry.isDir).length
  return [
    folders > 0 && `${folders} ${folders === 1 ? 'folder' : 'folders'}`,
    entries.length > folders &&
      `${entries.length - folders} ${entries.length - folders === 1 ? 'file' : 'files'}`,
  ]
    .filter(Boolean)
    .join(', ') || 'Empty folder'
}

export function textResult(value: unknown): TextResult | undefined {
  if (!isObject(value)) return undefined
  if (typeof value.stdout === 'string' && typeof value.exitCode === 'number')
    return {
      text: [value.stdout, value.stderr].filter(Boolean).join('\n'),
      exitCode: value.exitCode,
    }
  const fields = Object.keys(value).filter((key) => key !== 'op')
  const only = fields.length === 1 ? fields[0] : undefined
  if (only === 'content' || only === 'output') {
    const text = value[only]
    if (typeof text === 'string') return { text }
  }
  return undefined
}

/** The part of an output worth pasting elsewhere: the text a tool or model
 *  wrote, or else the whole recorded output. */
export function outputText(record: NodeRecord): string | undefined {
  if (record.type === 'image' || record.type === 'file') return undefined
  const parsed = parsedJSON(record)
  return (
    textResult(parsed)?.text ??
    httpResult(parsed)?.body ??
    generatedCodeResult(parsed)?.code ??
    (parsed === undefined
      ? contentText(record)
      : JSON.stringify(parsed, null, 2))
  )
}

export function reviewResult(value: unknown): ReviewResult | undefined {
  if (
    !isObject(value) ||
    typeof value.verdict !== 'string' ||
    typeof value.score !== 'number' ||
    !Array.isArray(value.issues)
  ) {
    return undefined
  }
  const issues = value.issues.filter(isReviewIssue)
  if (issues.length !== value.issues.length) return undefined
  return { verdict: value.verdict, score: value.score, issues }
}

export function httpResult(value: unknown): HTTPResult | undefined {
  if (
    !isObject(value) ||
    typeof value.status !== 'number' ||
    typeof value.body !== 'string'
  )
    return undefined
  return { status: value.status, body: value.body }
}

/** webAddress reads a link a person can open. Any other kind stays text. */
export function webAddress(value: unknown): URL | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined
  const url = new URL(value)
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined
}

/** publicLink is the page behind a web request's answer: the address GitHub,
 *  GitLab and Bitbucket give for people, next to the one for programs. */
export function publicLink(output: unknown): string | undefined {
  const response = httpResult(output)
  if (!response) return undefined
  let answer = (output as { bodyJson?: unknown }).bodyJson
  if (answer === undefined)
    try {
      answer = JSON.parse(response.body)
    } catch {
      return undefined
    }
  if (!isObject(answer)) return undefined
  const { html_url, web_url, links } = answer
  const page = isObject(links) && isObject(links.html) ? links.html.href : undefined
  return webAddress(html_url ?? web_url ?? page)?.href
}

/** publishedLink is the page of the last thing a run sent out. */
export const publishedLink = ({ workflow, nodes }: Audit): string | undefined =>
  workflow.nodes
    .filter(({ tool }) => tool?.toolName === 'http' && tool.input.method === 'POST')
    .map(({ id }) => publicLink(parsedJSON(nodes[id])))
    .findLast(Boolean)

export function generatedCodeResult(
  value: unknown,
): GeneratedCodeResult | undefined {
  if (
    !isObject(value) ||
    typeof value.language !== 'string' ||
    typeof value.path !== 'string' ||
    typeof value.code !== 'string' ||
    typeof value.summary !== 'string'
  ) {
    return undefined
  }
  return {
    language: value.language,
    path: value.path,
    code: value.code,
    summary: value.summary,
  }
}

export function riskReport(value: unknown): RiskReport | undefined {
  if (
    !isObject(value) ||
    typeof value.risk !== 'string' ||
    typeof value.score !== 'number' ||
    typeof value.summary !== 'string' ||
    !Array.isArray(value.dimensions) ||
    !Array.isArray(value.findings) ||
    !Array.isArray(value.actions)
  ) {
    return undefined
  }
  const dimensions = value.dimensions.filter(isRiskDimension)
  const findings = value.findings.filter(isRiskFinding)
  const actions = value.actions.filter(
    (action): action is string => typeof action === 'string',
  )
  if (
    dimensions.length !== value.dimensions.length ||
    findings.length !== value.findings.length ||
    actions.length !== value.actions.length
  ) {
    return undefined
  }
  return {
    risk: value.risk,
    score: value.score,
    summary: value.summary,
    dimensions,
    findings,
    actions,
  }
}

export const formatBytes = (text: string) =>
  formatSize(new TextEncoder().encode(text).length)

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function lineCount(text: string): string {
  const count = text.length === 0 ? 0 : text.split('\n').length
  return `${count} ${count === 1 ? 'line' : 'lines'}`
}

export function compactText(text: string, max = 180): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  return compact.length > max ? `${compact.slice(0, max - 1)}…` : compact
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isFolderEntry(value: unknown): value is FolderEntry {
  return (
    isObject(value) &&
    typeof value.name === 'string' &&
    typeof value.isDir === 'boolean' &&
    typeof value.size === 'number'
  )
}

function isReviewIssue(value: unknown): value is ReviewIssue {
  return (
    isObject(value) &&
    typeof value.severity === 'string' &&
    (value.line === undefined || typeof value.line === 'number') &&
    typeof value.message === 'string' &&
    (value.file === undefined || typeof value.file === 'string')
  )
}

function isRiskDimension(value: unknown): value is RiskDimension {
  return (
    isObject(value) &&
    typeof value.name === 'string' &&
    typeof value.score === 'number' &&
    typeof value.summary === 'string'
  )
}

function isRiskFinding(value: unknown): value is RiskFinding {
  return (
    isObject(value) &&
    typeof value.severity === 'string' &&
    typeof value.area === 'string' &&
    typeof value.message === 'string'
  )
}
