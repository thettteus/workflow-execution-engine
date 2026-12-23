import DOMPurify from 'dompurify'
import { Marked, type Tokens } from 'marked'
import { useEffect, useMemo, useRef, useState } from 'react'

// The repository's doc pages, bundled with the UI build so the Docs view always
// describes the binary it ships with (REQ-UI-29). Go tests keep the two
// references in step with the commands and the SDK's exported API.
import overview from '../../../docs/overview.md?raw'
import cliReference from '../../../docs/cli-reference.md?raw'
import sdkReference from '../../../docs/sdk-reference.md?raw'

const PAGES = [
  {
    id: 'overview',
    group: 'Get started',
    label: 'What is wee',
    file: 'overview.md',
    text: overview,
  },
  {
    id: 'cli',
    group: 'Reference',
    label: 'CLI',
    file: 'cli-reference.md',
    text: cliReference,
  },
  {
    id: 'sdk',
    group: 'Reference',
    label: 'Go SDK',
    file: 'sdk-reference.md',
    text: sdkReference,
  },
] as const

type Page = (typeof PAGES)[number]
type PageId = Page['id']

const GROUPS = [...new Set(PAGES.map((p) => p.group))]

const plain = (s: string) => s.replace(/[`*_]/g, '')
const slug = (page: PageId, s: string) =>
  `${page}-${plain(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

function sections(page: Page) {
  return new Marked()
    .lexer(page.text)
    .filter((t): t is Tokens.Heading => t.type === 'heading' && t.depth === 2)
    .map((t) => ({ id: slug(page.id, t.text), label: plain(t.text) }))
}

/** render turns a page into sanitized HTML: headings get ids for the section
 *  list, links to another page stay in the view, and links to repository
 *  files the view does not carry read as plain text. */
function render(page: Page) {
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
  const [pageId, setPageId] = useState<PageId>('overview')
  const [active, setActive] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const pages = useMemo(
    () => PAGES.map((p) => ({ ...p, html: render(p), sections: sections(p) })),
    [],
  )
  const toc = pages.find((p) => p.id === pageId)!.sections

  // Every page is one continuous scroll: the page list and the section list
  // jump within it, and follow it as the reader scrolls.
  function go(id: PageId, section?: string) {
    setPageId(id)
    setActive(section ?? null)
    document
      .getElementById(section ?? `doc-${id}`)
      ?.scrollIntoView({ block: 'start' })
  }

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const onScroll = () => {
      const line = scroller.getBoundingClientRect().top + 48
      const passed = (selector: string) =>
        [...scroller.querySelectorAll<HTMLElement>(selector)].filter(
          (el) => el.getBoundingClientRect().top <= line,
        )
      // At the bottom the last page and section win even if short.
      const atEnd =
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
      const page = atEnd
        ? PAGES[PAGES.length - 1].id
        : (passed('article[data-page]').at(-1)?.dataset.page as PageId)
      const sections = atEnd
        ? [...scroller.querySelectorAll<HTMLElement>('h2[id]')]
        : passed('h2[id]')
      setPageId(page ?? PAGES[0].id)
      setActive(sections.at(-1)?.id ?? null)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <main className="docs" aria-label="Docs">
      <nav data-arrows="xy" className="docs-nav" aria-label="Docs pages">
        {GROUPS.map((group) => (
          <section key={group}>
            <h2>{group}</h2>
            <ul>
              {PAGES.filter((p) => p.group === group).map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-current={p.id === pageId ? 'page' : undefined}
                    onClick={() => go(p.id)}
                  >
                    {p.label}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
      <div className="docs-scroll" ref={scrollRef}>
        <div
          className="docs-page"
          onClick={(e) => {
            const link = (e.target as Element).closest<HTMLElement>(
              'a[data-doc-page]',
            )
            if (!link) return
            e.preventDefault()
            go(link.dataset.docPage as PageId)
          }}
        >
          {pages.map((p) => (
            <article
              key={p.id}
              id={`doc-${p.id}`}
              data-page={p.id}
              className="docs-content"
              // Bundled repository Markdown, sanitized like every rendered page.
              dangerouslySetInnerHTML={{ __html: p.html }}
            />
          ))}
        </div>
        {toc.length > 1 && (
          <nav className="docs-toc" aria-label="On this page">
            <h2>On this page</h2>
            <ul>
              {toc.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-current={s.id === active ? 'location' : undefined}
                    onClick={() => go(pageId, s.id)}
                  >
                    {s.label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </main>
  )
}
