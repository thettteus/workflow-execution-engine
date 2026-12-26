import { useEffect, useState } from 'react'

import { bothThemes, languageOf, loadHighlighter } from '../highlighter'

/** Code colored for the current theme; plain text until the colors are ready. */
export function Code({
  text,
  language,
  wrap = false,
}: {
  text: string
  language: string
  wrap?: boolean
}) {
  const [html, setHtml] = useState<string | null>(null)
  const lang = languageOf(language)
  // Coloring takes one element for each word, which freezes the page in a long text.
  const plain = lang === 'text' || text.length > 200_000

  useEffect(() => {
    if (plain) return
    let cancelled = false
    loadHighlighter()
      .then((hl) => {
        if (!cancelled)
          setHtml(hl.codeToHtml(text, { lang, defaultColor: false, themes: bothThemes }))
      })
      .catch(() => {
        if (!cancelled) setHtml(null)
      })
    return () => {
      cancelled = true
    }
  }, [lang, plain, text])

  return html && !plain ? (
    <div
      className="code-block"
      data-wrap={wrap}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  ) : (
    <div className="code-block" data-wrap={wrap}>
      <pre>{text}</pre>
    </div>
  )
}
