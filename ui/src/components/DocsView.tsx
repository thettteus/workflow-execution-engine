import DOMPurify from 'dompurify'
import { Marked, type Tokens } from 'marked'
import { useEffect, useMemo, useRef, useState } from 'react'

// The repository's reference pages, bundled with the UI build so the Docs view
// always describes the binary it ships with (REQ-UI-29). Go tests keep both
// pages in step with the commands and the SDK's exported API.
import cliReference from '../../../docs/cli-reference.md?raw'
import sdkReference from '../../../docs/sdk-reference.md?raw'

const PAGES = [
  { id: 'cli', label: 'CLI', file: 'cli-reference.md', text: cliReference },
  { id: 'sdk', label: 'Go SDK', file: 'sdk-reference.md', text: sdkReference },
] as const

type PageId = (typeof PAGES)[number]['id']

const plain = (s: string) => s.replace(/[`*_]/g, '')
const slug = (page: PageId, s: string) =>
  `${page}-${plain(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

function sections(page: (typeof PAGES)[number]) {
  return new Marked()
    .lexer(page.text)
    .filter((t): t is Tokens.Heading => t.type === 'heading' && t.depth === 2)
    .map((t) => ({ id: slug(page.id, t.text), label: plain(t.text) }))
}

/** render turns a page into sanitized HTML: headings get ids for the section
 *  list, links to the other page stay in the view, and links to repository
 *  files the view does not carry read as plain text. */
function render(page: (typeof PAGES)[number]) {
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        const id = depth === 2 ? ` id="${slug(page.id, text)}"` : ''
        return `<h${depth}${id}>${this.parser.parseInline(tokens)}</h${depth}>`
      },
      link({ href, tokens }) {
        const label = this.parser.parseInline(tokens)
        const target = PAGES.find((p) => href.startsWith(p.file))
        if (target)
          return `<a href="#" data-doc-page="${target.id}">${label}</a>`
        if (/^https?:\/\//.test(href))
          return `<a href="${attr(href)}" rel="noreferrer">${label}</a>`
        return `<span class="docs-file-ref" title="${attr(`docs/${href}`)}">${label}</span>`
      },
    },
  })
  return DOMPurify.sanitize(marked.parse(page.text, { async: false }))
}

export function DocsView() {
  const [pageId, setPageId] = useState<PageId>('cli')
  const [active, setActive] = useState<string | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const page = PAGES.find((p) => p.id === pageId)!
  const html = useMemo(() => render(page), [page])
  const toc = useMemo(
    () => PAGES.map((p) => ({ ...p, sections: sections(p) })),
    [],
  )

  function open(id: PageId, section?: string) {
    setPageId(id)
    setActive(section ?? null)
    // The page renders first; then the section (or the top) comes into view.
    requestAnimationFrame(() => {
      const el = section ? document.getElementById(section) : null
      if (el) el.scrollIntoView({ block: 'start' })
      else contentRef.current?.scrollTo({ top: 0 })
    })
  }

  // The section list follows the reader: the last heading scrolled past wins.
  useEffect(() => {
    const content = contentRef.current
    if (!content) return
    const onScroll = () => {
      const top = content.getBoundingClientRect().top + 24
      let current: string | null = null
      for (const h of content.querySelectorAll<HTMLElement>('h2[id]'))
        if (h.getBoundingClientRect().top <= top) current = h.id
      setActive(current)
    }
    content.addEventListener('scroll', onScroll, { passive: true })
    return () => content.removeEventListener('scroll', onScroll)
  }, [pageId])

  return (
    <main className="docs" aria-label="Docs">
      <nav className="docs-nav" aria-label="Docs pages">
        {toc.map((p) => (
          <div key={p.id} className="docs-nav-group">
            <button
              type="button"
              className="docs-nav-page"
              aria-current={p.id === pageId ? 'page' : undefined}
              onClick={() => open(p.id)}
            >
              {p.label}
            </button>
            {p.id === pageId && (
              <ul>
                {p.sections.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      aria-current={s.id === active ? 'location' : undefined}
                      onClick={() => open(p.id, s.id)}
                    >
                      {s.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </nav>
      <div className="docs-scroll" ref={contentRef}>
        <article
          className="docs-content"
          // Bundled repository Markdown, sanitized like every rendered page.
          dangerouslySetInnerHTML={{ __html: html }}
          onClick={(e) => {
            const link = (e.target as Element).closest<HTMLElement>(
              'a[data-doc-page]',
            )
            if (!link) return
            e.preventDefault()
            open(link.dataset.docPage as PageId)
          }}
        />
        <p className="docs-source">
          From <code>docs/{page.file}</code> in this build
        </p>
      </div>
    </main>
  )
}
