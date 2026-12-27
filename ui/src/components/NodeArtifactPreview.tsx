import { useMemo, useState, type ReactNode } from 'react'

import {
  artifactURL,
  downloadName,
  SHOWN_FIELDS,
  writtenAnswer,
  type Artifact,
} from '../core/artifact'
import type { NodeRecord } from '../core/audit'
import {
  compactText,
  folderListing,
  folderSummary,
  generatedCodeResult,
  isObject,
  parsedJSON,
  reviewResult,
  riskReport,
  type FolderEntry,
  type ReviewResult,
} from '../core/artifactPresentation'
import { duration, exactMoney } from '../core/chartData'
import { workflowLabel } from '../core/labels'
import { useDismissed, useOpenFindings } from '../dismissed'
import { useArtifact, useTextChange } from '../stepArtifact'
import { ArtifactSize, ArtifactStart, Fields } from './ArtifactView'
import { ArtifactViewer } from './ArtifactViewer'
import { CopyButton } from './CopyButton'
import { Icon } from './Icon'
import { OpenPage } from './OpenPage'
import { WorkspaceDialog } from './WorkspaceDialog'

// NodeArtifactPreview is what a step made, on the step itself: its name and
// size, how it starts, where it is, and the actions on it. It opens the same
// ArtifactViewer that Run activity and the step settings use.
export function NodeArtifactPreview({
  stepId,
  record,
  ai,
  ms,
  compact,
}: {
  stepId: string
  record: NodeRecord | undefined
  /** An AI step has a cost to show. */
  ai?: boolean
  ms?: number
  compact?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const artifact = useArtifact(record, stepId)
  const answer = useMemo(() => (record?.hash ? parsedJSON(record) : undefined), [record])
  const change = useTextChange(artifact?.base64 ? undefined : (artifact?.text ?? answer), stepId)
  if (!record?.hash) return null

  const page = artifact?.link
  const dialog = expanded && (
    <WorkspaceDialog
      title={`${workflowLabel(stepId)} output`}
      description={[
        artifact?.format ?? record.type,
        ms !== undefined && `took ${duration(ms)}`,
        ai && `AI cost ${exactMoney(record.costUsd ?? 0)}`,
      ]
        .filter(Boolean)
        .join(' · ')}
      onClose={() => setExpanded(false)}
    >
      <div className="dialog-content">
        <ArtifactViewer
          record={record}
          name={stepId}
          step={stepId}
          onLeave={() => setExpanded(false)}
        />
      </div>
    </WorkspaceDialog>
  )
  if (compact)
    return (
      <div className="nodrag step-card-output-link" onClick={(e) => e.stopPropagation()}>
        <button type="button" aria-label="Open output" onClick={() => setExpanded(true)}>
          Output
          <Icon name="expand" />
        </button>
        {page && <OpenPage href={page} on="small-card" />}
        {dialog}
      </div>
    )

  // A file that was there before starts at what changed in it.
  const drawn: Artifact | undefined = change
    ? { name: change.name.split('/').pop()!, format: 'diff', text: change.diff }
    : artifact
  const shown: Start = drawn
    ? {
        name: drawn.name,
        detail: <ArtifactSize artifact={drawn} />,
        start: <ArtifactStart artifact={drawn} />,
        text: change?.after ?? drawn.text,
        file: drawn.name,
      }
    : { text: JSON.stringify(answer, null, 2), ...answerStart(answer, record.hash) }
  return (
    <div
      className="nodrag step-card-output"
      role="group"
      aria-label="Step output"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="step-card-output-bar">
        <strong title={shown.name}>{shown.name}</strong>
        <span>{shown.detail}</span>
        {shown.text && <CopyButton text={shown.text} label="Copy output" iconOnly />}
        <a
          className="icon-button"
          title="Download output"
          aria-label="Download output"
          href={
            artifact
              ? artifactURL(artifact)
              : `data:text/plain;charset=utf-8,${encodeURIComponent(shown.text ?? '')}`
          }
          download={artifact ? downloadName(artifact, stepId) : (shown.file ?? `${stepId}.json`)}
        >
          <Icon name="download" />
        </a>
        <button
          type="button"
          className="icon-button"
          title="Open output"
          aria-label="Open output"
          onClick={() => setExpanded(true)}
        >
          <Icon name="expand" />
        </button>
      </div>
      {/* The button above is the way in for the keyboard. */}
      <div className="step-card-output-start" onClick={() => setExpanded(true)}>
        {shown.start}
      </div>
      {page && <OpenPage href={page} on="card" />}
      {dialog}
    </div>
  )
}

interface Start {
  /** What came out, in a word or two. */
  name: string
  detail?: ReactNode
  start: ReactNode
  /** What to copy, when it is not the whole record. */
  text?: string
  /** What a downloaded copy is called. */
  file?: string
}

/** The start of an answer in fields: each kind says the most with its own. */
function answerStart(answer: unknown, output: string): Start {
  const review = reviewResult(answer)
  if (review)
    return {
      name: 'Review',
      detail: <OpenFindings output={output} total={review.issues.length} />,
      start: <ReviewStart review={review} output={output} />,
    }
  const entries = folderListing(answer)
  if (entries)
    return { name: 'Folder', detail: folderSummary(entries), start: <FolderStart entries={entries} /> }
  const generated = generatedCodeResult(answer)
  if (generated)
    return {
      name: generated.path.split('/').pop()!,
      detail: generated.language,
      start: generated.summary,
      text: generated.code,
      file: generated.path.split('/').pop(),
    }
  const risk = riskReport(answer)
  if (risk)
    return {
      name: 'Risk report',
      detail: <OpenFindings output={output} total={risk.findings.length} />,
      start: (
        <>
          <Score tone={riskTones.find(([from]) => risk.score >= from)![1]} score={risk.score}>
            {risk.risk} risk
          </Score>
          {risk.summary}
        </>
      ),
    }
  const written = writtenAnswer(answer)
  const fields = isObject(answer) || Array.isArray(answer) ? Object.keys(answer).length : 0
  const detail = `${fields} ${fields === 1 ? 'field' : 'fields'}`
  if (written)
    return { name: written.name, detail: `1 of ${detail}`, start: <ArtifactStart artifact={written} /> }
  const shown = fields > SHOWN_FIELDS ? `${SHOWN_FIELDS} of ` : ''
  return { name: 'Answer', detail: shown + detail, start: fields > 0 && <Fields value={answer as object} /> }
}

const riskTones: [number, string][] = [
  [75, 'text-red-700'],
  [50, 'text-orange-700'],
  [25, 'text-amber-700'],
  [-Infinity, 'text-emerald-700'],
]

const verdictTones: Record<string, string> = {
  approve: 'text-emerald-700',
  'request-changes': 'text-red-700',
}

/** The result of a review or a report, above its first words. */
function Score({ tone, score, children }: { tone: string; score: number; children: ReactNode }) {
  return (
    <p className="artifact-score">
      <strong className={tone}>{children}</strong>
      <span>{score}/100</span>
    </p>
  )
}

function FolderStart({ entries }: { entries: FolderEntry[] }) {
  return (
    <ul>
      {entries.slice(0, 8).map(({ name, isDir }) => (
        <li key={name}>
          <Icon name={isDir ? 'folder' : 'file'} />
          <span>{name}</span>
        </li>
      ))}
    </ul>
  )
}

function OpenFindings({ output, total }: { output?: string; total: number }) {
  return useOpenFindings(output, total)
}

function ReviewStart({ review, output }: { review: ReviewResult; output: string }) {
  const dismissed = useDismissed(output)
  const first = review.issues.find((_, i) => !dismissed.includes(i))
  return (
    <>
      <Score tone={verdictTones[review.verdict] ?? 'text-amber-700'} score={review.score}>
        {review.verdict}
      </Score>
      {first && compactText(first.message, 200)}
    </>
  )
}
