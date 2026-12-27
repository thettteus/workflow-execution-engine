import { useMemo, useState, type ComponentProps, type ReactNode } from 'react'

import { artifactURL, downloadName, fieldArtifact, isLong, type Artifact } from '../core/artifact'
import type { NodeRecord } from '../core/audit'
import { contentText } from '../core/audit'
import {
  folderListing,
  folderSummary,
  formatBytes,
  formatSize,
  generatedCodeResult,
  isObject,
  lineCount,
  parsedJSON,
  reviewResult,
  riskReport,
  type FolderEntry,
  type GeneratedCodeResult,
  type ReviewResult,
  type RiskReport,
} from '../core/artifactPresentation'
import type { TextChange } from '../core/approvals'
import { textHunks } from '../core/lineDiff'
import { useOpenFindings } from '../dismissed'
import { LANGUAGES, languageOf } from '../highlighter'
import { useArtifact, useTextChange } from '../stepArtifact'
import { ArtifactView } from './ArtifactView'
import { Code } from './Code'
import { CopyButton } from './CopyButton'
import { DiffFiles } from './DiffView'
import { Findings } from './Findings'
import { Icon } from './Icon'
import { OpenPage } from './OpenPage'

// ArtifactViewer shows what a step made as the thing it is (REQ-UI-04,
// REQ-UI-63): a diff, a rendered Markdown text, a file in its colors, an image,
// a PDF, a review. The recorded JSON stays one press away.
export function ArtifactViewer({
  record,
  name = 'output',
  step,
  onLeave,
}: {
  record: NodeRecord | undefined
  /** What a downloaded copy is called, without its extension. */
  name?: string
  /** The step it came from, when its run is on screen: its findings then have
   *  what to do about each. */
  step?: string
  /** Closes what the output is read in, for an action that leads elsewhere. */
  onLeave?: () => void
}) {
  if (!record || !record.hash) {
    return <p className="text-xs text-neutral-400">No output yet</p>
  }
  if (!record.content) {
    return <p className="text-xs text-neutral-400">The record of this run does not have its content.</p>
  }
  return (
    <div>
      <OutputContent record={record} name={name} step={step} onLeave={onLeave} />
      <p className="output-record">
        Recorded as {record.type ?? 'unknown'} {record.hash}
      </p>
    </div>
  )
}

interface ViewProps {
  record: NodeRecord
  name: string
  step?: string
  onLeave?: () => void
}

function OutputContent({ record, name, step, onLeave }: ViewProps) {
  const artifact = useArtifact(record, step)
  if (artifact) return <ArtifactOutput record={record} name={name} step={step} artifact={artifact} />
  switch (record.type) {
    case 'code':
      return <CodeView record={record} name={name} />
    case 'test-result':
      return <TestResultView record={record} name={name} />
    default:
      return <AnswerOutput record={record} name={name} step={step} onLeave={onLeave} />
  }
}

/** The actions on what is on screen: the text as it reads, ready to paste. */
function OutputBar({
  text,
  file,
  href = `data:text/plain;charset=utf-8,${encodeURIComponent(text ?? '')}`,
  children,
}: {
  text?: string
  file: string
  /** Where the file is, when it is not the text. */
  href?: string
  children?: ReactNode
}) {
  return (
    <div className="output-bar">
      {children}
      <span>
        {text && <CopyButton text={text} />}
        <a className="btn" href={href} download={file}>
          <Icon name="download" />
          Download
        </a>
      </span>
    </div>
  )
}

/** The ways to read one output: what it changed, how it reads, and what was
 *  recorded, which is the shape a workflow reads fields from. */
type Reading = 'changes' | 'formatted' | 'json'

const readings: Record<Reading, [label: string, icon: ComponentProps<typeof Icon>['name']]> = {
  changes: ['Changes', 'unfold'],
  formatted: ['Formatted', 'view'],
  json: ['JSON', 'code'],
}

function ReadingSwitch({
  of,
  reading,
  onChange,
}: {
  of: Reading[]
  reading: Reading
  onChange: (reading: Reading) => void
}) {
  if (of.length < 2) return null
  return (
    <div className="segmented" role="group" aria-label="How to read it" data-arrows="x">
      {of.map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={reading === name}
          onClick={() => onChange(name)}
        >
          <Icon name={readings[name][1]} />
          {readings[name][0]}
        </button>
      ))}
    </div>
  )
}

function RecordedJSON({ value }: { value: unknown }) {
  return <Code text={JSON.stringify(value, null, 2)} language="json" wrap />
}

/** One thing a step made or read, with the page it is on. A file that was there
 *  before opens at what changed in it. */
function ArtifactOutput({ record, name, step, artifact }: ViewProps & { artifact: Artifact }) {
  const [chosen, setChosen] = useState<Reading>()
  const change = useTextChange(artifact.base64 ? undefined : artifact.text, step)
  const recorded = parsedJSON(record)
  const reading = chosen ?? (change ? 'changes' : 'formatted')
  const options: Reading[] = [
    ...(change ? ['changes' as const] : []),
    'formatted',
    ...(recorded !== undefined ? ['json' as const] : []),
  ]
  const raw = reading === 'json'
  return (
    <div>
      <OutputBar
        text={raw ? JSON.stringify(recorded, null, 2) : artifact.text}
        file={raw ? `${name}.json` : downloadName(artifact, name)}
        href={raw ? undefined : artifactURL(artifact)}
      >
        <ReadingSwitch of={options} reading={reading} onChange={setChosen} />
        {artifact.link && <OpenPage href={artifact.link} />}
      </OutputBar>
      {raw ? (
        <RecordedJSON value={recorded} />
      ) : change && reading === 'changes' ? (
        <ChangeView change={change} />
      ) : (
        <ArtifactView artifact={artifact} />
      )}
    </div>
  )
}

function ChangeView({ change: { name, before, after } }: { change: TextChange }) {
  // New hunks lose their colors until the next highlight, and a page that shows a
  // run draws again four times a second.
  const hunks = useMemo(() => textHunks(before, after), [before, after])
  return <DiffFiles files={[{ name, type: 'modify', hunks, before, after }]} />
}

/** An answer in fields, such as a review: each kind has its own view. One that
 *  has a file that was there before opens at what changed in it. */
function AnswerOutput({ record, name, step, onLeave }: ViewProps) {
  const [chosen, setChosen] = useState<Reading>()
  const recorded = parsedJSON(record)
  const change = useTextChange(recorded, step)
  const reading = chosen ?? (change ? 'changes' : 'formatted')
  const { view, text, file }: Readable =
    reading === 'json'
      ? { view: <RecordedJSON value={recorded} /> }
      : change && reading === 'changes'
        ? {
            view: (
              <AnswerView
                answer={Object.fromEntries(
                  Object.entries(isObject(recorded) ? recorded : {}).filter(
                    ([, value]) => value !== change.after,
                  ),
                )}
              >
                <ChangeView change={change} />
              </AnswerView>
            ),
            text: change.after,
            file: change.name.split('/').pop(),
          }
        : readable(recorded, { output: record.hash!, step, onLeave })
  return (
    <div>
      <OutputBar text={text ?? JSON.stringify(recorded, null, 2)} file={file ?? `${name}.json`}>
        <ReadingSwitch
          of={[...(change ? ['changes' as const] : []), 'formatted', 'json']}
          reading={reading}
          onChange={setChosen}
        />
      </OutputBar>
      {view}
    </div>
  )
}

interface Readable {
  view: ReactNode
  /** The text in the output, when that is what a person came for. */
  text?: string
  file?: string
}

/** Where findings are: what their actions need to know. */
type Origin = Omit<ComponentProps<typeof Findings>, 'items'>

/** The best way to read an answer. */
function readable(value: unknown, origin: Origin): Readable {
  const review = reviewResult(value)
  if (review) {
    // What a workflow asks for beside the verdict, such as a comment to publish.
    const more = Object.fromEntries(Object.entries(value as object).filter(([key]) => !(key in review)))
    return {
      view: (
        <>
          <ReviewView result={review} origin={origin} />
          <AnswerView answer={more} />
        </>
      ),
    }
  }
  const generated = generatedCodeResult(value)
  if (generated)
    return {
      view: <GeneratedCodeView result={generated} />,
      text: generated.code,
      file: generated.path.split('/').pop(),
    }
  const risk = riskReport(value)
  if (risk) return { view: <RiskReportView report={risk} origin={origin} /> }
  const entries = folderListing(value)
  if (entries) return { view: <FolderView entries={entries} /> }
  return { view: isObject(value) ? <AnswerView answer={value} /> : <JSONTree value={value} /> }
}

/** Short fields as a list, then each long text as the kind of text it is. */
function AnswerView({ answer, children }: { answer: Record<string, unknown>; children?: ReactNode }) {
  const long = Object.entries(answer).filter(
    (field): field is [string, string] => typeof field[1] === 'string' && isLong(field[1]),
  )
  const short = Object.entries(answer).filter(([key]) => !long.some(([name]) => name === key))
  return (
    <div className="answer">
      {short.length > 0 && (
        <dl>
          {short.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>
                {value !== null && typeof value === 'object' ? <JSONTree value={value} /> : String(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {long.map(([key, text]) => (
        <ArtifactView key={key} artifact={fieldArtifact(key, text)} />
      ))}
      {children}
    </div>
  )
}

function FolderView({ entries }: { entries: FolderEntry[] }) {
  return (
    <div className="output-folder">
      <p>{folderSummary(entries)}</p>
      <ul>
        {entries.map((entry) => (
          <li key={entry.name}>
            <Icon name={entry.isDir ? 'folder' : 'file'} />
            <span>{entry.name}</span>
            {entry.isDir ? (
              <span className="sr-only">folder</span>
            ) : (
              <small>{formatSize(entry.size)}</small>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function GeneratedCodeView({ result }: { result: GeneratedCodeResult }) {
  return (
    <div>
      <div className="mb-2 border-b border-neutral-200 pb-2">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-neutral-900 px-3 py-1 text-xs font-semibold text-white">
            {result.language}
          </span>
          <span
            className="truncate font-mono text-xs text-neutral-700"
            title={result.path}
          >
            {result.path}
          </span>
        </div>
        <p className="mt-1.5 text-sm text-neutral-700">{result.summary}</p>
      </div>
      <CodeBlock text={result.code} language={result.language} />
    </div>
  )
}

function RiskReportView({ report, origin }: { report: RiskReport; origin: Origin }) {
  const tone = scoreTone(report.score)
  const found = useOpenFindings(origin.output, report.findings.length)
  return (
    <div>
      <div className="flex items-start gap-3 border-b border-neutral-200 pb-3">
        <div
          className={`flex h-14 w-14 shrink-0 items-center justify-center rounded text-lg font-semibold ${tone.badge}`}
        >
          {report.score}
        </div>
        <div className="min-w-0">
          <div className={`text-sm font-semibold ${tone.text}`}>
            {report.risk} risk
          </div>
          <p className="mt-0.5 text-sm text-neutral-700">{report.summary}</p>
        </div>
      </div>

      <div className="mt-3 space-y-2.5" aria-label="Risk dimensions">
        {report.dimensions.map((dimension) => {
          const dimensionTone = scoreTone(dimension.score)
          return (
            <div key={dimension.name}>
              <div className="mb-1 flex items-center justify-between gap-3 text-xs">
                <span className="font-medium text-neutral-800">
                  {dimension.name}
                </span>
                <span className="font-mono text-neutral-500">
                  {dimension.score}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-neutral-100">
                <div
                  className={`h-full ${dimensionTone.bar}`}
                  style={{ width: `${clampScore(dimension.score)}%` }}
                />
              </div>
              <p className="mt-1 text-xs text-neutral-500">
                {dimension.summary}
              </p>
            </div>
          )
        })}
      </div>

      {report.findings.length > 0 && (
        <div className="mt-4">
          <div className="text-xs font-semibold text-neutral-500">{found}</div>
          <Findings
            items={report.findings.map(({ area, message }) => ({ kind: area, message }))}
            {...origin}
          />
        </div>
      )}

      {report.actions.length > 0 && (
        <div className="mt-4">
          <div className="text-xs font-semibold text-neutral-500">
            Actions
          </div>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-neutral-800">
            {report.actions.map((action, index) => (
              <li key={index}>{action}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, score))
}

function scoreTone(score: number): {
  badge: string
  text: string
  bar: string
} {
  if (score >= 75)
    return {
      badge: 'bg-red-100 text-red-800',
      text: 'text-red-700',
      bar: 'bg-red-500',
    }
  if (score >= 50)
    return {
      badge: 'bg-orange-100 text-orange-800',
      text: 'text-orange-700',
      bar: 'bg-orange-500',
    }
  if (score >= 25)
    return {
      badge: 'bg-amber-100 text-amber-800',
      text: 'text-amber-700',
      bar: 'bg-amber-500',
    }
  return {
    badge: 'bg-emerald-100 text-emerald-800',
    text: 'text-emerald-700',
    bar: 'bg-emerald-500',
  }
}

function ReviewView({ result, origin }: { result: ReviewResult; origin: Origin }) {
  const found = useOpenFindings(origin.output, result.issues.length)
  const verdictTone =
    result.verdict === 'approve'
      ? 'bg-emerald-100 text-emerald-800'
      : result.verdict === 'request-changes'
        ? 'bg-red-100 text-red-800'
        : 'bg-amber-100 text-amber-800'
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-2">
        <span
          className={`rounded px-2 py-1 text-xs font-semibold ${verdictTone}`}
        >
          {result.verdict}
        </span>
        <span className="font-mono text-sm font-semibold text-neutral-900">
          {result.score}/100
        </span>
        <span className="text-xs text-neutral-500">{found}</span>
      </div>
      {result.issues.length === 0 ? (
        <p className="py-3 text-sm text-neutral-600">No actionable findings.</p>
      ) : (
        <Findings
          items={result.issues.map(({ severity, ...issue }) => ({ kind: severity, ...issue }))}
          {...origin}
        />
      )}
    </div>
  )
}

function JSONTree({ value, depth = 0 }: { value: unknown; depth?: number }) {
  // A multi-line string (e.g. a Worker's own generated source file, embedded
  // as a plain Contract field) is unreadable JSON.stringify'd — newlines come
  // out as literal "\n" on one long line. Render it as real, pre-formatted
  // text instead; short strings keep the compact quoted form.
  if (typeof value === 'string' && value.includes('\n')) {
    return (
      <pre className="mt-0.5 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--fill)] p-3.5 font-mono text-[13px] leading-normal text-neutral-700">
        {value}
      </pre>
    )
  }
  if (value === null || typeof value !== 'object') {
    return <span className="text-neutral-700">{JSON.stringify(value)}</span>
  }
  const entries = Array.isArray(value)
    ? value.map((v, i) => [String(i), v] as const)
    : Object.entries(value)
  return (
    <ul className="space-y-0.5" style={{ paddingLeft: depth === 0 ? 0 : 12 }}>
      {entries.map(([k, v]) => (
        <li key={k} className="font-mono text-xs">
          <span className="text-neutral-500">{k}: </span>
          {v !== null && typeof v === 'object' ? (
            <JSONTree value={v} depth={depth + 1} />
          ) : (
            <JSONTree value={v} depth={depth + 1} />
          )}
        </li>
      ))}
      {entries.length === 0 && (
        <li className="font-mono text-xs text-neutral-400">
          {Array.isArray(value) ? '[]' : '{}'}
        </li>
      )}
    </ul>
  )
}

function CodeView({ record, name }: ViewProps) {
  const text = contentText(record) ?? ''
  return (
    <div>
      <OutputBar
        text={text}
        file={`${name}.${extensionForLanguage(languageFromRecord(record))}`}
      />
      <CodeBlock text={text} language={languageFromRecord(record)} />
    </div>
  )
}

function CodeBlock({
  text,
  language,
}: {
  text: string
  language: string
}) {
  const [wrap, setWrap] = useState(false)
  const [selectedLanguage, setSelectedLanguage] = useState(() =>
    languageOf(language),
  )

  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
        <select
          value={selectedLanguage}
          onChange={(e) => setSelectedLanguage(e.target.value)}
          aria-label="code language"
          className="workspace-input viewer-filter"
        >
          {LANGUAGES.map((lang) => (
            <option key={lang} value={lang}>
              {lang}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn"
          onClick={() => setWrap((w) => !w)}
        >
          {wrap ? 'No wrap' : 'Wrap'}
        </button>
        <span className="ml-auto font-mono text-xs text-neutral-400">
          {lineCount(text)} · {formatBytes(text)}
        </span>
      </div>
      <Code text={text} language={selectedLanguage} wrap={wrap} />
    </div>
  )
}

function extensionForLanguage(language: string): string {
  const extensions: Record<string, string> = {
    go: 'go',
    typescript: 'ts',
    javascript: 'js',
    json: 'json',
    yaml: 'yaml',
    bash: 'sh',
    markdown: 'md',
    text: 'txt',
  }
  return extensions[language] ?? 'txt'
}

function languageFromRecord(record: NodeRecord): string {
  const hash = (record.hash ?? '').toLowerCase()
  if (hash.endsWith('.go')) return 'go'
  if (hash.endsWith('.ts') || hash.endsWith('.tsx')) return 'typescript'
  if (hash.endsWith('.js') || hash.endsWith('.jsx')) return 'javascript'
  if (hash.endsWith('.json')) return 'json'
  if (hash.endsWith('.yaml') || hash.endsWith('.yml')) return 'yaml'
  if (hash.endsWith('.sh')) return 'bash'
  if (hash.endsWith('.md')) return 'markdown'
  return 'text'
}

function TestResultView({ record, name }: ViewProps) {
  const text = contentText(record) ?? ''
  let parsed:
    { passed?: boolean; summary?: string; output?: string } | undefined
  try {
    parsed = JSON.parse(text)
  } catch {
    // Some producers may emit the raw log only — render it below regardless.
  }
  const passed = parsed?.passed
  return (
    <div>
      <OutputBar text={parsed?.output ?? text} file={`${name}.txt`} />
      {passed != null && (
        <div
          className={`mb-1.5 inline-block rounded px-1.5 py-0.5 text-xs font-medium ${passed ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}
        >
          {passed ? 'pass' : 'fail'}
        </div>
      )}
      {parsed?.summary && (
        <p className="mb-1.5 text-xs text-neutral-700">{parsed.summary}</p>
      )}
      <pre className="max-h-[52vh] overflow-auto rounded-lg bg-[var(--fill)] p-3.5 font-mono text-[13px] leading-normal text-neutral-700">
        {parsed?.output ?? text}
      </pre>
    </div>
  )
}
