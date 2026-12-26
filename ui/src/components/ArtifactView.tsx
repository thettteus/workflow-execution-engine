import type { ReactNode } from 'react'

import { artifactSize, artifactURL, SHOWN_FIELDS, type Artifact } from '../core/artifact'
import { diffStat, looksLikeDiff } from '../core/lineDiff'
import { languageOf } from '../highlighter'
import { Code } from './Code'
import { DiffStat, DiffView, FilePreview } from './DiffView'
import { Icon } from './Icon'
import { Markdown } from './Markdown'

const pretty = (json: string) => JSON.stringify(JSON.parse(json), null, 2)

/** ArtifactView is the whole of what a step made, as its own kind of file. */
export function ArtifactView({ artifact }: { artifact: Artifact }) {
  const { name, format, status, failed } = artifact
  const answered = status && (
    <span className="artifact-status" data-failed={failed}>
      {status}
    </span>
  )
  if (format === 'diff')
    return (
      <>
        {failed && <p className="artifact-above">{answered}</p>}
        <DiffView text={artifact.text} />
      </>
    )
  return (
    <div className="diff-file">
      <p className="diff-file-name artifact-name">
        <span>{name}</span>
        <small>{artifactSize(artifact)}</small>
        {answered}
      </p>
      {whole(artifact)}
    </div>
  )
}

function whole(artifact: Artifact): ReactNode {
  const { name, format, text, base64 } = artifact
  if (base64 === undefined && text === '')
    return <p className="artifact-note">It finished without any text.</p>
  switch (format) {
    case 'markdown':
      return (
        <div className="diff-preview">
          <Markdown text={text} />
        </div>
      )
    case 'json':
      return (
        <div className="diff-preview">
          <Code text={pretty(text)} language="json" wrap />
        </div>
      )
    case 'image':
      return <img className="artifact-image" src={artifactURL(artifact)} alt={name} />
    case 'pdf':
      return (
        <object
          className="artifact-pdf"
          type="application/pdf"
          data={artifactURL(artifact)}
          aria-label={name}
        >
          <p className="artifact-note">This browser does not show PDFs. Download it to read it.</p>
        </object>
      )
    case 'binary':
      return (
        <p className="artifact-note">
          A file of type {artifact.contentType}, which has no preview. Download it to open it.
        </p>
      )
    default:
      return <FilePreview name={name} text={text} />
  }
}

/** Lines that a step card has room for, with some to spare. */
const START = 6

/** ArtifactStart is the first look at it on a step card, in the same colors and
 *  shapes as the whole. */
export function ArtifactStart({ artifact }: { artifact: Artifact }) {
  const { name, format, text, base64, contentType } = artifact
  if (format === 'image') return <img src={artifactURL(artifact)} alt={name} />
  if (base64 !== undefined)
    return (
      <p className="artifact-file">
        <Icon name="file" />
        <span>
          <strong>{format === 'pdf' ? 'PDF' : contentType}</strong>
          {format === 'pdf' ? 'Open it to read it here' : 'Open it to download it'}
        </span>
      </p>
    )
  if (text.trim() === '') return <p className="token-muted">It finished without any text.</p>
  const lines = text.trimEnd().split('\n')
  switch (format) {
    case 'markdown':
      return <Markdown text={lines.slice(0, START * 2).join('\n').slice(0, 800)} />
    case 'diff': {
      const first = lines.findIndex((line) => /^(\+(?!\+\+)|-(?!--))/.test(line))
      return <DiffLines lines={lines.slice(Math.max(first, 0), Math.max(first, 0) + START)} />
    }
    case 'json':
      return <Fields value={JSON.parse(text) as object} />
    case 'terminal':
      // A command says how it went at the end.
      return <pre>{lines.slice(-4).join('\n')}</pre>
    default: {
      const start = lines.slice(0, START).join('\n').slice(0, 800)
      const language = languageOf(name.split('.').pop() ?? '')
      return language === 'text' ? <pre>{start}</pre> : <Code text={start} language={language} />
    }
  }
}

function DiffLines({ lines }: { lines: string[] }) {
  return (
    <pre className="artifact-lines">
      {lines.map((line, i) => (
        <span key={i} data-line={line[0]}>
          {line || ' '}
        </span>
      ))}
    </pre>
  )
}

/** The size of an artifact beside its name; for a diff, what it changes. */
export function ArtifactSize({ artifact }: { artifact: Artifact }) {
  return looksLikeDiff(artifact.text) ? (
    <DiffStat {...diffStat(artifact.text)} />
  ) : (
    artifactSize(artifact)
  )
}

/** Fields shows the first values of an object, or of a list by what names each. */
export function Fields({ value }: { value: object }) {
  return (
    <dl>
      {Object.entries(value)
        .slice(0, SHOWN_FIELDS)
        .map(([key, item]) => (
          <div key={key}>
            <dt>{Array.isArray(value) ? Number(key) + 1 : key}</dt>
            <dd>{inWords(item)}</dd>
          </div>
        ))}
    </dl>
  )
}

function inWords(value: unknown): string {
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? 'item' : 'items'}`
  if (value === null || typeof value !== 'object') return String(value).slice(0, 120)
  const { title, name, label, message, id } = value as Record<string, unknown>
  const called = [title, name, label, message, id].find((v) => ['string', 'number'].includes(typeof v))
  return String(called ?? JSON.stringify(value)).slice(0, 120)
}
