import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Decoration,
  Diff,
  Hunk,
  markEdits,
  tokenize,
  type HunkData,
  type HunkTokens,
  type TokenNode,
  type ViewType,
} from 'react-diff-view'
import 'react-diff-view/style/index.css'

import type { FileChange } from '../core/definitionChanges'
import {
  countChanges,
  filesInDiff,
  newLines,
  oldLines,
  replaceHunk,
} from '../core/lineDiff'
import { bothThemes, languageOf, loadHighlighter } from '../highlighter'
import { Code } from './Code'
import { EditLines } from './EditLines'
import { Icon } from './Icon'
import { Markdown } from './Markdown'

// Marking and coloring a very long file would hold up the page.
const MAX_MARKED_LINES = 3000

/** A diff as text, such as the output of a tool. */
export function DiffView({ text }: { text: string }) {
  const files = useMemo(
    () =>
      filesInDiff(text).map(
        ({ type, oldPath, newPath, hunks }): FileChange => ({
          name:
            type === 'delete'
              ? oldPath
              : type === 'rename'
                ? `${oldPath} → ${newPath}`
                : newPath,
          type: type as FileChange['type'],
          hunks,
        }),
      ),
    [text],
  )
  if (files.length === 0) return <pre className="diff-raw">{text}</pre>
  return <DiffFiles files={files} />
}

/** The files as they read once changed, or what is different in them. */
type View = 'preview' | ViewType

const viewNames: Record<View, string> = {
  preview: 'Preview',
  unified: 'Unified',
  split: 'Split',
}

/** Takes a file as the person changed it, or says why it cannot. */
export type EditFile = (name: string, text: string) => string | undefined

/** A change as developers read it on a pull request: one box for each file,
 *  removed lines in red and added ones in green. With onEdit the change is not
 *  final yet, and a person can write in it. */
export function DiffFiles({
  files,
  onEdit,
  plain = false,
}: {
  files: FileChange[]
  onEdit?: EditFile
  /** Only the changes, where the room is small and their number is beside. */
  plain?: boolean
}) {
  const canPreview =
    files.length > 0 &&
    files.every(({ type, after }) => type !== 'delete' && after !== undefined)
  // A new file has nothing to compare with: it opens as it reads.
  const [chosen, setView] = useState<View>(
    !plain && canPreview && files.every(({ type }) => type === 'add') ? 'preview' : 'unified',
  )
  const view = chosen === 'preview' && !canPreview ? 'unified' : chosen
  // The files while one is written in: it stays, even once nothing in it differs.
  const [held, setHeld] = useState<FileChange[] | null>(null)
  const shown =
    held?.map(
      (old) => files.find(({ name }) => name === old.name) ?? { ...old, hunks: [] },
    ) ?? files
  const { added, removed } = countChanges(files.flatMap((file) => file.hunks))
  if (shown.length === 0)
    return <p className="token-muted">Nothing is different.</p>
  return (
    <div className="diff-view">
      {!plain && <div className="diff-toolbar">
        <p>
          <b>
            {files.length} changed {files.length === 1 ? 'file' : 'files'}
          </b>{' '}
          with {added} {added === 1 ? 'addition' : 'additions'} and {removed}{' '}
          {removed === 1 ? 'deletion' : 'deletions'}
        </p>
        <div className="segmented" role="group" aria-label="Diff view" data-arrows="x">
          {(Object.keys(viewNames) as View[])
            .filter((name) => canPreview || name !== 'preview')
            .map((name) => (
              <button
                key={name}
                type="button"
                data-view={name}
                aria-pressed={view === name}
                onClick={() => setView(name)}
              >
                {viewNames[name]}
              </button>
            ))}
        </div>
      </div>}
      {shown.map((file, i) => (
        <FileDiff
          key={`${i} ${file.name}`}
          {...file}
          view={view}
          onEdit={onEdit && ((text) => onEdit(file.name, text))}
          onEditing={(editing) => setHeld(editing ? files : null)}
        />
      ))}
    </div>
  )
}

const states: Partial<Record<FileChange['type'], string>> = {
  add: 'New',
  delete: 'Deleted',
  rename: 'Renamed',
}

interface Editing {
  /** The hunk, or the whole file. */
  at: number | 'file'
  /** The change and its new text when it was opened: the lines around the ones
   *  being written stay where they are. */
  hunks: HunkData[]
  after: string
}

function FileDiff({
  name,
  type,
  hunks,
  before = '',
  after,
  view,
  onEdit,
  onEditing,
}: FileChange & {
  view: View
  onEdit?: (text: string) => string | undefined
  onEditing: (editing: boolean) => void
}) {
  const [editing, setEditing] = useState<Editing | null>(null)
  const box = useRef<HTMLDetailsElement>(null)
  const drawn = editing?.hunks ?? hunks
  const tokens = useTokens(drawn, name)
  const text = onEdit && type !== 'delete' ? after : undefined

  function open(at: Editing['at']) {
    setEditing({ at, hunks, after: text! })
    onEditing(true)
  }

  function close() {
    const at = editing?.at
    setEditing(null)
    onEditing(false)
    // Back to the button that opened it, once it is drawn again.
    requestAnimationFrame(() => {
      const button = (which: string) =>
        box.current?.querySelector<HTMLElement>(`[data-edit${which}]`)
      ;(button(`="${at}"`) ?? button(''))?.focus()
    })
  }

  function editor({ at, hunks, after }: Editing) {
    const hunk = at === 'file' ? undefined : hunks[at]
    return (
      <EditLines
        name={name}
        before={hunk ? oldLines(hunk) : before.split('\n')}
        start={hunk ? newLines(hunk).join('\n') : after}
        onChange={(lines) =>
          onEdit?.(hunk ? replaceHunk(after, hunk, lines.split('\n')) : lines)
        }
        onDone={close}
        onCancel={() => {
          onEdit?.(after)
          close()
        }}
      />
    )
  }

  return (
    <details ref={box} className="diff-file" open>
      <summary>
        <span title={name}>{name}</span>
        {states[type] && <small>{states[type]}</small>}
        <DiffStat {...countChanges(hunks)} />
      </summary>
      {text !== undefined && !editing && (
        <div className="diff-file-actions">
          <button type="button" data-edit="file" onClick={() => open('file')}>
            <Icon name="edit" />
            Edit file
          </button>
        </div>
      )}
      {editing?.at === 'file' ? (
        editor(editing)
      ) : view === 'preview' && !editing ? (
        <FilePreview name={name} text={after ?? ''} />
      ) : drawn.length === 0 ? (
        <p>No lines to show: a binary file, or only its name or mode changed.</p>
      ) : (
        <Diff
          viewType={view === 'split' ? 'split' : 'unified'}
          diffType={type}
          hunks={drawn}
          tokens={tokens}
          renderToken={renderToken}
        >
          {(shown) =>
            shown.flatMap((hunk, i) => [
              ...(hunk.content
                ? [
                    <Decoration key={`at-${i}`} className="diff-hunk-at">
                      {/* One element: given two, it puts the first in the gutter. */}
                      <div className="diff-hunk-head">
                        <span>{hunk.content}</span>
                        {text !== undefined && !editing && (
                          <>
                            <button
                              type="button"
                              data-edit={i}
                              title="Write in these lines"
                              onClick={() => open(i)}
                            >
                              <Icon name="edit" />
                              Edit
                            </button>
                            <button
                              type="button"
                              title="Put these lines back as they were"
                              onClick={() =>
                                onEdit?.(replaceHunk(text, hunk, oldLines(hunk)))
                              }
                            >
                              <Icon name="undo" />
                              Undo
                            </button>
                          </>
                        )}
                      </div>
                    </Decoration>,
                  ]
                : []),
              editing?.at === i ? (
                <Decoration key={i} className="diff-hunk-edit">
                  {editor(editing)}
                </Decoration>
              ) : (
                <Hunk key={i} hunk={hunk} />
              ),
            ])
          }
        </Diff>
      )}
    </details>
  )
}

/** A file as a person reads it: Markdown as text, and the rest in its colors. */
export function FilePreview({ name, text }: { name: string; text: string }) {
  const language = languageOf(name.split('.').pop() ?? '')
  return (
    <div className="diff-preview">
      {language === 'markdown' ? (
        <Markdown text={text} />
      ) : (
        <Code text={text} language={language} wrap />
      )}
    </div>
  )
}

/** How much changed, in numbers and in five squares. */
export function DiffStat({ added, removed }: { added: number; removed: number }) {
  const total = added + removed
  const squares = Math.min(total, 5)
  const green =
    removed === 0
      ? squares
      : Math.min(
          squares - 1,
          Math.max(added > 0 ? 1 : 0, Math.round((added / total) * squares)),
        )
  return (
    <span
      className="diff-stat"
      role="img"
      aria-label={`${added} added, ${removed} removed`}
    >
      <b data-added>+{added}</b>
      <b data-removed>−{removed}</b>
      {Array.from({ length: 5 }, (_, i) => (
        <i key={i} data-fill={i < green ? 'added' : i < squares ? 'removed' : ''} />
      ))}
    </span>
  )
}

/** The changed words of each line at once, then the colors of the language. */
function useTokens(hunks: HunkData[], name: string) {
  const short =
    hunks.reduce((sum, hunk) => sum + hunk.changes.length, 0) <= MAX_MARKED_LINES
  const language = languageOf(name.split('.').pop() ?? '')
  const marked = useMemo(
    () =>
      short
        ? tokenize(hunks, { enhancers: [markEdits(hunks, { type: 'block' })] })
        : undefined,
    [hunks, short],
  )
  const [colored, setColored] = useState<{ hunks: HunkData[]; tokens: HunkTokens }>()

  useEffect(() => {
    if (!short || language === 'text') return
    let cancelled = false
    loadHighlighter()
      .then((highlighter) => {
        if (cancelled) return
        const highlight = (text: string): TokenNode[] =>
          highlighter
            .codeToTokensWithThemes(text, { lang: language, themes: bothThemes })
            .flatMap((line, i) => [
              ...(i > 0 ? [{ type: 'text', value: '\n' }] : []),
              ...line.map(({ content, variants }) => ({
                type: 'color',
                style: {
                  '--shiki-light': variants.light.color,
                  '--shiki-dark': variants.dark.color,
                },
                children: [{ type: 'text', value: content }],
              })),
            ])
        setColored({
          hunks,
          tokens: tokenize(hunks, {
            highlight: true,
            refractor: { highlight },
            language,
            enhancers: [markEdits(hunks, { type: 'block' })],
          }),
        })
      })
      .catch(() => {}) // Red and green are already there.
    return () => {
      cancelled = true
    }
  }, [hunks, language, short])

  return colored?.hunks === hunks ? colored.tokens : marked
}

function renderToken(token: TokenNode, _: unknown, i: number) {
  if (token.type === 'text') return token.value
  return (
    <span
      key={i}
      className={token.type === 'edit' ? 'diff-code-edit' : 'shiki-token'}
      style={token.style}
    >
      {token.children?.map((child, at) => renderToken(child, _, at))}
    </span>
  )
}
