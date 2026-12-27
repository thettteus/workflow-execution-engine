import { sentTexts } from './approvals'
import { contentText, type NodeRecord } from './audit'
import {
  formatSize,
  httpResult,
  isObject,
  lineCount,
  parsedJSON,
  publicLink,
  textResult,
  webAddress,
} from './artifactPresentation'
import { workflowLabel } from './labels'
import { looksLikeDiff } from './lineDiff'

export type ArtifactFormat =
  | 'diff'
  | 'markdown'
  | 'json'
  | 'terminal'
  /** Text or code, by the end of its name. */
  | 'text'
  | 'image'
  | 'pdf'
  | 'binary'

/** What a step made, as the thing itself and not the record around it. */
export interface Artifact {
  /** Its file name, or in a word what it is. */
  name: string
  format: ArtifactFormat
  /** Empty for a file that is not text. */
  text: string
  base64?: string
  contentType?: string
  /** The page a person can open: the one it made, or the one it was read from. */
  link?: string
  /** How the command or the site answered, such as "exit code 1". */
  status?: string
  failed?: boolean
}

type Input = Record<string, unknown> | undefined

/** artifactIn finds what a step made in what was recorded of it. `input` is
 *  what its tool was given: only that names a file, and only that has the text
 *  of one it wrote or sent. An answer in fields has no single artifact. */
export function artifactIn(record: NodeRecord, input?: Input): Artifact | undefined {
  if (!record.content || record.type === 'code') return undefined
  if (record.type === 'image') return binary(undefined, record.content, 'image/png')
  if (record.type === 'file') return binary(undefined, record.content, undefined)
  const text = contentText(record)
  if (text === undefined) return binary(undefined, record.content, undefined)
  if (record.type === 'diff') return { name: 'Diff', format: 'diff', text }
  if (record.type === 'markdown' || record.type === 'report')
    return { name: 'Text', format: 'markdown', text }
  const output = parsedJSON(record)
  return output === undefined ? textArtifact(undefined, text) : artifactOf(output, input)
}

export function artifactOf(output: unknown, input?: Input): Artifact | undefined {
  if (!isObject(output)) return undefined
  const response = httpResult(output)
  if (response) return webArtifact(output, response, input)

  const name = fileName(input?.path)
  if (typeof output.contentBase64 === 'string')
    return binary(name, output.contentBase64, output.contentType)
  if (typeof output.bytesWritten === 'number')
    return typeof input?.content === 'string'
      ? textArtifact(name ?? 'File', input.content)
      : undefined

  const result = textResult(output)
  if (!result) return Object.keys(output).length === 1 ? writtenAnswer(output) : undefined
  if (result.exitCode !== undefined)
    return {
      name: 'Terminal',
      format: looksLikeDiff(result.text) ? 'diff' : 'terminal',
      text: result.text,
      status: `exit code ${result.exitCode}`,
      failed: result.exitCode !== 0,
    }
  if (typeof output.op === 'string' && !looksLikeDiff(result.text))
    return { name: `git ${output.op}`, format: 'terminal', text: result.text }
  return textArtifact(name, result.text)
}

function webArtifact(
  output: Record<string, unknown>,
  { status, body }: { status: number; body: string },
  input: Input,
): Artifact {
  const answer = {
    link: publicLink(output) ?? (input?.method === 'GET' ? webAddress(input.url)?.href : undefined),
    status: `HTTP ${status}`,
    failed: status < 200 || status >= 300,
  }
  const name = fileName(webAddress(input?.url)?.pathname)
  if (typeof output.bodyBase64 === 'string')
    return { ...binary(name, output.bodyBase64, output.contentType), ...answer }
  const sent = answer.failed ? undefined : sentText(input)
  if (sent)
    return { ...textArtifact(publicLink(output) ? 'Published' : 'Sent', sent, true), ...answer }
  const read = textArtifact(input?.method === 'POST' ? undefined : name, body)
  return { ...read, ...answer, name: read.name === 'Text' ? 'Response' : read.name }
}

/** The text a request carried for people to read. */
function sentText(input: Input): string | undefined {
  if (input?.method !== 'POST') return undefined
  const long = sentTexts(input).map(([, text]) => text)
  if (long.length > 0) return long.reduce((a, b) => (b.length > a.length ? b : a))
  const { body, text } = isObject(input.bodyJson) ? input.bodyJson : {}
  return [body, text].find((value) => typeof value === 'string' && value !== '') as string | undefined
}

/** The long text in an AI step's answer, when it has one. */
export function writtenAnswer(output: unknown): Artifact | undefined {
  const [field, text] =
    Object.entries(output ?? {}).find(([, value]) => typeof value === 'string' && isLong(value)) ?? []
  return field ? fieldArtifact(field, text as string) : undefined
}

export const fieldArtifact = (field: string, text: string) =>
  textArtifact(workflowLabel(field.replace(/([a-z])([A-Z])/g, '$1 $2')), text, true)

/** A field that needs lines of its own. */
export const isLong = (text: string) => text.includes('\n') || text.length > 160

/** `titled` is for a name that says what the text is for, and is not a file's. */
export function textArtifact(name: string | undefined, text: string, titled = false): Artifact {
  const type = titled ? undefined : name?.split('.').pop()?.toLowerCase()
  // One with only plain characters in it arrives as text.
  if (/^%PDF-\p{ASCII}*$/u.test(text)) return binary(name, btoa(text), 'application/pdf')
  if (looksLikeDiff(text)) return { name: name ?? 'Diff', format: 'diff', text }
  if (/^\s*[[{]/.test(text))
    try {
      JSON.parse(text)
      return { name: name ?? 'JSON', format: 'json', text }
    } catch {
      // Not JSON: it stays as it is.
    }
  if (type === 'md' || type === 'markdown' || ((!name || titled) && looksLikeMarkdown(text)))
    return { name: name ?? 'Text', format: 'markdown', text }
  return { name: name ?? 'Text', format: 'text', text }
}

/** One long line, or marks that prose has and code does not. */
const looksLikeMarkdown = (text: string) =>
  (text !== '' && !text.trimEnd().includes('\n')) ||
  /^(#{2,6} |[-*] |\d+\. |> |```)/m.test(text) || /\*\*[^*\n]+\*\*|\]\(https?:/.test(text)

const shownTypes: Record<string, [ArtifactFormat, string]> = {
  'application/pdf': ['pdf', 'PDF'],
  'image/png': ['image', 'Image'],
  'image/jpeg': ['image', 'Image'],
  'image/gif': ['image', 'Image'],
  'image/webp': ['image', 'Image'],
}

function binary(name: string | undefined, base64: string, type: unknown): Artifact {
  const contentType = typeof type === 'string' ? type : 'application/octet-stream'
  const [format, called] = shownTypes[contentType] ?? ['binary', 'File']
  return { name: name ?? called, format, text: '', base64, contentType }
}

/** The last part of a path, when it names a file. */
function fileName(path: unknown): string | undefined {
  const last = typeof path === 'string' ? path.split('/').pop() : undefined
  return last && /\.[a-z]\w*$/i.test(last) && !last.includes('${') ? last : undefined
}

/** Fields of an answer that a step card has room for. */
export const SHOWN_FIELDS = 4

/** How much there is of it. */
export function artifactSize({ format, text, base64 }: Artifact): string {
  if (base64 !== undefined)
    return formatSize(Math.floor((base64.replace(/=+$/, '').length * 3) / 4))
  if (format === 'json') {
    const value = JSON.parse(text) as object
    const count = Object.keys(value).length
    const unit = Array.isArray(value) ? 'item' : 'field'
    return `${count} ${unit}${count === 1 ? '' : 's'}`
  }
  return lineCount(text.replace(/\n$/, ''))
}

const extensions: Partial<Record<ArtifactFormat, string>> = {
  diff: 'diff',
  markdown: 'md',
  json: 'json',
  pdf: 'pdf',
}

/** What a downloaded copy is called: its own name, or the one of the step. */
export const downloadName = ({ name, format, contentType }: Artifact, step: string) =>
  /\.[a-z]\w*$/i.test(name)
    ? name
    : `${step}.${extensions[format] ?? (format === 'image' ? contentType!.split('/')[1] : format === 'binary' ? 'bin' : 'txt')}`

/** Where a browser draws or downloads it from. */
export const artifactURL = ({ base64, contentType, text }: Artifact) =>
  base64 === undefined
    ? `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`
    : `data:${contentType};base64,${base64}`
