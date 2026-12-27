import { workflowLabel } from './labels'

/** What a text can name that opens somewhere. */
export interface Known {
  steps: string[]
  files: string[]
  runs: string[]
}

export interface Piece {
  text: string
  open?: { kind: 'step' | 'file' | 'run'; name: string }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Cuts a text where it names a step, a file or a run (REQ-AUTHOR-13). A step
 *  called "save" is also a word, so a name of one word counts only between
 *  quotes or as code. */
export function mentions(text: string, { steps, files, runs }: Known): Piece[] {
  const names = new Map<string, Piece['open']>()
  for (const name of steps) {
    names.set(workflowLabel(name), { kind: 'step', name })
    names.set(name, { kind: 'step', name })
  }
  for (const name of files) names.set(name, { kind: 'file', name })
  for (const name of runs) names.set(name, { kind: 'run', name })
  if (names.size === 0) return [{ text }]
  const all = [...names.keys()].sort((a, b) => b.length - a.length).map(escaped)
  const found = new RegExp(
    `(?<open>[\`"“'])?(?<![\\p{L}\\p{N}_/.-])(?<name>${all.join('|')})(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}])(?<close>[\`"”'])?`,
    'gu',
  )
  const pieces: Piece[] = []
  let last = 0
  for (const match of text.matchAll(found)) {
    const { open: before, name, close: after } = match.groups!
    const open = names.get(name)!
    const quoted = Boolean(before && after)
    if (open.kind === 'step' && !quoted && !/[-_ ]/.test(name)) continue
    // Code marks go: the link is the mark now.
    const code = before === '`' && after === '`'
    const from = match.index + (code || !before ? 0 : 1)
    const to = match.index + match[0].length - (code || !after ? 0 : 1)
    if (from > last) pieces.push({ text: text.slice(last, from) })
    pieces.push({ text: name, open })
    last = to
  }
  if (last < text.length) pieces.push({ text: text.slice(last) })
  return pieces
}
