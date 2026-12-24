import DOMPurify from 'dompurify'
import { Marked, type Token, type Tokens } from 'marked'

// Turns a repository Markdown page into the parts the Docs view draws: an
// opening, then one section for each second-level heading.

export interface DocSource {
  id: string
  file: string
  text: string
}

export type DocBlock =
  | { kind: 'html'; html: string }
  /** A list whose every entry opens with a bold name. */
  | { kind: 'terms'; terms: { name: string; html: string }[] }
  | { kind: 'code'; text: string; lang: string }

export interface DocSection {
  id: string
  /** The heading's name alone: `wee run`, without what the command takes. */
  label: string
  /** The whole heading, as sanitized HTML. */
  title: string
  /** Its first sentence, in plain text. */
  summary: string
  /** Every word of it, in plain text, for search. */
  text: string
  blocks: DocBlock[]
}

export interface DocPage {
  title: string
  intro: DocBlock[]
  sections: DocSection[]
}

const slug = (s: string) =>
  plain(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** Inline Markdown without its marks: links keep their words. */
function plain(s: string) {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** What a reader sees of a block, without the marks of a table or a list. */
function wordsOf(token: Token) {
  if (token.type === 'code') return token.text
  if (token.type === 'table')
    return [token.header, ...token.rows]
      .flat()
      .map((cell: Tokens.TableCell) => cell.text)
      .join(' ')
  return token.raw.replace(/^\s*(?:[-*]|\d+\.|#+) /gm, '')
}

const afterName = / (<[^>]*>|— .*)$/

export function parseDoc(source: DocSource, all: DocSource[]): DocPage {
  // Links to another page stay in the view. Links to repository files the view
  // does not carry read as plain text.
  const marked = new Marked({
    renderer: {
      link({ href, tokens }) {
        const label = this.parser.parseInline(tokens)
        const [file, hash] = href.split('#')
        const target = file ? all.find((doc) => doc.file === file) : source
        if (target)
          return `<a href="#" data-doc-page="${target.id}"${hash ? ` data-doc-section="${attr(`${target.id}-${hash}`)}"` : ''}>${label}</a>`
        if (/^https?:\/\//.test(href))
          return `<a href="${attr(href)}" rel="noreferrer">${label}</a>`
        return `<span class="docs-file-ref" title="${attr(`docs/${href}`)}">${label}</span>`
      },
    },
  })
  const inline = (s: string) =>
    DOMPurify.sanitize(marked.parseInline(s, { async: false }))

  const blocks = (tokens: Token[]) => {
    const result: DocBlock[] = []
    for (const token of tokens) {
      if (token.type === 'space') continue
      if (token.type === 'code') {
        result.push({ kind: 'code', text: token.text, lang: token.lang ?? '' })
        continue
      }
      const terms = token.type === 'list' && termsOf(token as Tokens.List)
      if (terms) {
        result.push({
          kind: 'terms',
          terms: terms.map(([name, text]) => ({ name, html: inline(text) })),
        })
        continue
      }
      const html = DOMPurify.sanitize(marked.parser([token]))
      const last = result.at(-1)
      if (last?.kind === 'html') last.html += html
      else result.push({ kind: 'html', html })
    }
    return result
  }

  const tokens = marked.lexer(source.text)
  const isHeading = (token: Token, depth: number): token is Tokens.Heading =>
    token.type === 'heading' && token.depth === depth
  const starts = tokens.flatMap((token, index) =>
    isHeading(token, 2) ? [index] : [],
  )
  const title = tokens.find((token) => isHeading(token, 1))
  return {
    title: title ? plain(title.text) : '',
    intro: blocks(
      tokens
        .slice(0, starts[0] ?? tokens.length)
        .filter((token) => token !== title),
    ),
    sections: starts.map((start, index) => {
      const heading = tokens[start] as Tokens.Heading
      const body = tokens.slice(start + 1, starts[index + 1] ?? tokens.length)
      const first = body.find((token) => token.type === 'paragraph')
      const words = first ? plain((first as Tokens.Paragraph).text) : ''
      return {
        id: `${source.id}-${slug(heading.text)}`,
        label: plain(heading.text).replace(afterName, ''),
        title: inline(heading.text),
        // A period inside a file name or a number does not end the sentence.
        summary: /^.*?[.:?](?= |$)/.exec(words)?.[0].replace(/:$/, '.') ?? words,
        text: plain(body.map(wordsOf).join(' ')),
        blocks: blocks(body),
      }
    }),
  }
}

/** The names and explanations of a list such as "- **Inputs**: values a run…". */
function termsOf(list: Tokens.List) {
  const terms = list.items.map((item) =>
    /^\*\*([^*]+)\*\*:\s+([\s\S]+)$/.exec(item.text.trim()),
  )
  if (list.ordered || !terms.every((term) => term !== null)) return undefined
  return terms.map(([, name, text]): [string, string] => [
    name,
    text[0].toUpperCase() + text.slice(1),
  ])
}

export interface DocMatch {
  section: DocSection
  /** Text around the match, and where the match sits in it. */
  before: string
  match: string
  after: string
}

/** Sections with every word of the query, those named after it first. */
export function searchDocs(sections: DocSection[], query: string): DocMatch[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const named = (section: DocSection) =>
    words.every((word) => section.label.toLowerCase().includes(word))
  return sections
    .filter((section) => {
      const all = `${section.label} ${section.text}`.toLowerCase()
      return words.every((word) => all.includes(word))
    })
    .sort((a, b) => Number(named(b)) - Number(named(a)))
    .map((section) => {
      const at = named(section)
        ? -1
        : section.text.toLowerCase().indexOf(words[0])
      if (at < 0)
        return { section, before: section.summary, match: '', after: '' }
      const from = Math.max(0, section.text.lastIndexOf(' ', at - 24) + 1)
      const end = at + words[0].length
      return {
        section,
        before: `${from > 0 ? '…' : ''}${section.text.slice(from, at)}`,
        match: section.text.slice(at, end),
        after: section.text.slice(end, end + 70),
      }
    })
}
