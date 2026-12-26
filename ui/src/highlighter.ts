import type { HighlighterCore } from 'shiki'

// A lazily-created, module-level singleton (shiki's createHighlighterCore is
// expensive): every code block shares it rather than re-loading the WASM grammar
// engine. A small, fixed lang set keeps this a fine-grained bundle, not shiki's
// full ~100-language default.
let highlighterPromise: Promise<HighlighterCore> | null = null

export function loadHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const { createHighlighterCore } = await import('shiki/core')
      const { createOnigurumaEngine } = await import('shiki/engine/oniguruma')
      const wasm = await import('shiki/wasm')
      return createHighlighterCore({
        themes: [
          import('@shikijs/themes/github-light'),
          import('@shikijs/themes/github-dark'),
        ],
        langs: [
          import('@shikijs/langs/go'),
          import('@shikijs/langs/typescript'),
          import('@shikijs/langs/javascript'),
          import('@shikijs/langs/json'),
          import('@shikijs/langs/yaml'),
          import('@shikijs/langs/bash'),
          import('@shikijs/langs/markdown'),
        ],
        engine: createOnigurumaEngine(wasm),
      })
    })()
  }
  return highlighterPromise
}

/** Colors for both themes at once; the style sheet picks the one on screen. */
export const bothThemes = { light: 'github-light', dark: 'github-dark' }

export const LANGUAGES = [
  'text',
  'go',
  'typescript',
  'javascript',
  'json',
  'yaml',
  'bash',
  'markdown',
]

const aliases: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  shell: 'bash',
  sh: 'bash',
  md: 'markdown',
  yml: 'yaml',
  golang: 'go',
}

/** The language of a name or file extension, or plain text. */
export function languageOf(name: string): string {
  const language = aliases[name.toLowerCase()] ?? name.toLowerCase()
  return LANGUAGES.includes(language) ? language : 'text'
}
