import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

// The repository's doc pages, bundled with the UI build so the Docs view always
// describes the binary it ships with (REQ-UI-29). Go tests keep the two
// references in step with the commands and the SDK's exported API.
import overview from '../../../docs/overview.md?raw'
import cliReference from '../../../docs/cli-reference.md?raw'
import sdkReference from '../../../docs/sdk-reference.md?raw'
import { detailOf } from '../browserHistory'
import { parseDoc, searchDocs, type DocBlock } from '../core/docs'
import type { StepIconName } from '../core/steps'
import { loadHighlighter } from '../highlighter'
import { useKept } from '../kept'
import { CopyButton } from './CopyButton'
import { StepIcon } from './StepIcon'

const SOURCES = [
  {
    id: 'overview',
    group: 'Get started',
    label: 'What is wee',
    hint: 'Workflows, runs and the three ways to use them',
    file: 'overview.md',
    text: overview,
  },
  {
    id: 'cli',
    group: 'Reference',
    label: 'CLI',
    hint: 'Every command and its flags',
    file: 'cli-reference.md',
    text: cliReference,
  },
  {
    id: 'sdk',
    group: 'Reference',
    label: 'Go SDK',
    hint: 'Build and run workflows from Go',
    file: 'sdk-reference.md',
    text: sdkReference,
  },
] as const

type PageId = (typeof SOURCES)[number]['id']

const GROUPS = [...new Set(SOURCES.map((page) => page.group))]

export function DocsView() {
  const pages = useMemo(
    () =>
      SOURCES.map((source) => ({ ...source, ...parseDoc(source, [...SOURCES]) })),
    [],
  )
  const [pageId, setPageId] = useKept<PageId>(detailOf('docs'), 'overview')
  const [active, setActive] = useState<string>()
  const [query, setQuery] = useState('')
  // On a narrow screen the page list opens from a button.
  const [listed, setListed] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const index = pages.findIndex(({ id }) => id === pageId)
  const page = pages[index]
  const next = pages[index + 1]
  const isReference = page.group === 'Reference'
  const results = searchDocs(
    pages.flatMap(({ sections }) => sections),
    query,
  )
  const pageOf = (section: string) =>
    pages.find(({ sections }) => sections.some(({ id }) => id === section))!

  function go(id: PageId, section?: string) {
    flushSync(() => {
      setPageId(id)
      setActive(section)
      setQuery('')
      setListed(false)
    })
    const target = section && document.getElementById(section)
    if (target) target.scrollIntoView?.({ block: 'start' })
    else if (scrollRef.current) scrollRef.current.scrollTop = 0
  }

  // A page the browser goes back to starts at its top too.
  const drawn = useRef(pageId)
  useLayoutEffect(() => {
    if (drawn.current !== pageId && scrollRef.current) scrollRef.current.scrollTop = 0
    drawn.current = pageId
  }, [pageId])

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const onScroll = () => {
      const line = scroller.getBoundingClientRect().top + 48
      const sections = [
        ...scroller.querySelectorAll<HTMLElement>('.docs-section'),
      ]
      // At the bottom the last section wins even if it is short.
      const atEnd =
        scroller.scrollTop > 0 &&
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
      setActive(
        (atEnd
          ? sections
          : sections.filter((el) => el.getBoundingClientRect().top <= line)
        ).at(-1)?.id,
      )
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <main className="docs" aria-label="Docs">
      <nav
        data-arrows="y"
        className="docs-nav"
        aria-label="Docs pages"
        data-listed={listed}
      >
        <button
          type="button"
          className="docs-nav-toggle"
          aria-expanded={listed}
          onClick={() => setListed(!listed)}
        >
          <span>
            {page.sections.find(({ id }) => id === active)?.label ?? page.label}
          </span>
          {listed ? 'Close' : 'All pages'}
        </button>
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            const first = results[0]?.section.id
            if (first) go(pageOf(first).id, first)
          }}
        >
          <input
            type="search"
            className="workspace-input"
            placeholder="Search docs"
            aria-label="Search docs"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </form>
        {query.trim() ? (
          <section aria-label="Search results">
            <p role="status">
              {results.length === 0
                ? `Nothing about “${query.trim()}”. Try a command or a flag.`
                : `${results.length} ${results.length === 1 ? 'section' : 'sections'}`}
            </p>
            <ul className="docs-results">
              {results.map(({ section, before, match, after }) => (
                <li key={section.id}>
                  <button
                    type="button"
                    onClick={() => go(pageOf(section.id).id, section.id)}
                  >
                    <strong>{section.label}</strong>
                    <small>{pageOf(section.id).label}</small>
                    <span>
                      {before}
                      {match && <mark>{match}</mark>}
                      {after}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          GROUPS.map((group) => (
            <section key={group}>
              <h2>{group}</h2>
              <ul>
                {pages
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={item.id === pageId ? 'page' : undefined}
                        onClick={() => go(item.id)}
                      >
                        <PageIcon id={item.id} />
                        {item.label}
                      </button>
                      {item.id === pageId && (
                        <ul aria-label={`Sections of ${item.label}`}>
                          {item.sections.map(({ id, label }) => (
                            <li key={id}>
                              <button
                                type="button"
                                aria-current={
                                  id === active ? 'location' : undefined
                                }
                                onClick={() => go(item.id, id)}
                              >
                                {label}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
              </ul>
            </section>
          ))
        )}
      </nav>
      <div className="docs-scroll" ref={scrollRef}>
        <article
          key={pageId}
          className="docs-page view-in"
          data-reference={isReference}
          onClick={(e) => {
            const link = (e.target as Element).closest<HTMLElement>(
              'a[data-doc-page]',
            )
            if (!link) return
            e.preventDefault()
            go(link.dataset.docPage as PageId, link.dataset.docSection)
          }}
        >
          <header className="docs-intro">
            <h1>{page.title}</h1>
            <Blocks blocks={page.intro} />
          </header>
          {isReference ? (
            <ul className="docs-index" aria-label="Sections of this page">
              {page.sections
                .filter(({ summary }) => summary)
                .map(({ id, label, summary }) => (
                  <li key={id}>
                    <button type="button" onClick={() => go(pageId, id)}>
                      <strong>{label}</strong>
                      <span>{summary}</span>
                    </button>
                  </li>
                ))}
            </ul>
          ) : (
            <ExampleRun />
          )}
          {page.sections.map(({ id, title, blocks }) => (
            <section key={id} id={id} className="docs-section">
              <h2 dangerouslySetInnerHTML={{ __html: title }} />
              <Blocks blocks={blocks} />
            </section>
          ))}
          {next && (
            <button
              type="button"
              className="docs-next"
              onClick={() => go(next.id)}
            >
              <PageIcon id={next.id} />
              <span>
                <strong>Next: {next.label}</strong>
                {next.hint}
              </span>
            </button>
          )}
        </article>
      </div>
    </main>
  )
}

const termIcons: Record<string, StepIconName> = {
  'AI step': 'ai',
  'Tool step': 'tool',
  Inputs: 'files',
  Limits: 'limit',
  'This app': 'app',
  'The terminal': 'terminal',
  Go: 'code',
}

/** The HTML here is bundled repository Markdown, sanitized when it is parsed. */
function Blocks({ blocks }: { blocks: DocBlock[] }) {
  return blocks.map((block, index) =>
    block.kind === 'code' ? (
      <Code key={index} text={block.text} lang={block.lang} />
    ) : block.kind === 'terms' ? (
      <dl key={index} className="docs-terms">
        {block.terms.map(({ name, html }) => (
          <div key={name}>
            <dt>
              {termIcons[name] && <StepIcon name={termIcons[name]} />}
              {name}
            </dt>
            <dd dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        ))}
      </dl>
    ) : (
      <div
        key={index}
        className="docs-text"
        dangerouslySetInnerHTML={{ __html: block.html }}
      />
    ),
  )
}

const languages: Record<string, { name: string; lang?: string }> = {
  sh: { name: 'Terminal', lang: 'bash' },
  go: { name: 'Go', lang: 'go' },
  yaml: { name: 'YAML', lang: 'yaml' },
  json: { name: 'JSON', lang: 'json' },
}

function Code({ text, lang }: { text: string; lang: string }) {
  const [html, setHtml] = useState<string>()
  const { name, lang: grammar } = languages[lang] ?? { name: 'Output' }
  useEffect(() => {
    if (!grammar) return
    let cancelled = false
    loadHighlighter().then(
      (highlighter) => {
        if (!cancelled)
          setHtml(
            highlighter.codeToHtml(text, { lang: grammar, theme: 'github-dark' }),
          )
      },
      () => {}, // The plain text is already there.
    )
    return () => {
      cancelled = true
    }
  }, [grammar, text])
  return (
    <figure className="docs-code">
      <figcaption>
        {name}
        <CopyButton text={text} />
      </figcaption>
      {html ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre>
          <code>{text}</code>
        </pre>
      )}
    </figure>
  )
}

/** A run at a glance: what goes together, and where it waits for a person. */
function ExampleRun() {
  return (
    <figure className="docs-example">
      <div aria-hidden="true">
        <Step icon="http" name="Fetch the change" kind="Web request" />
        <Wire kind="fork" />
        <div>
          <Step icon="ai" name="Review it" kind="AI step" />
          <Step icon="ai" name="Check security" kind="AI step" />
        </div>
        <Wire kind="join" />
        <Step icon="person" name="You approve" kind="The run waits" />
        <Wire kind="line" />
        <Step icon="git" name="Commit the fix" kind="Git" />
      </div>
      <figcaption>
        An example workflow. Steps that do not depend on each other run together,
        and the run waits for you before it changes anything.
      </figcaption>
    </figure>
  )
}

function Step({
  icon,
  name,
  kind,
}: {
  icon: StepIconName
  name: string
  kind: string
}) {
  return (
    <div className="step-card" data-step={icon === 'ai' ? 'ai' : 'tool'}>
      <StepIcon name={icon} />
      <p>
        <strong>{name}</strong>
        <span>{kind}</span>
      </p>
    </div>
  )
}

const wires = {
  line: 'M0 50H100',
  fork: 'M0 50H30Q50 50 50 40V35Q50 25 70 25H100M30 50Q50 50 50 60V65Q50 75 70 75H100',
  join: 'M0 25H30Q50 25 50 35V40Q50 50 70 50H100M0 75H30Q50 75 50 65V60Q50 50 70 50',
}

function Wire({ kind }: { kind: keyof typeof wires }) {
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d={wires[kind]} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

const pageIcons: Record<PageId, string> = {
  overview: 'M3 4h4v3H3zM9 9h4v3H9zM7 5.5h2.5a1.5 1.5 0 0 1 1.5 1.5v2',
  cli: 'M2.5 3h11v10h-11zM5 6.5 7 8 5 9.5M8.5 10h2.5',
  sdk: 'M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4',
}

function PageIcon({ id }: { id: PageId }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d={pageIcons[id]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
