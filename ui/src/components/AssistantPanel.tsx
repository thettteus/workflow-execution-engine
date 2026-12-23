import { type ReactNode, useEffect, useId, useRef, useState } from 'react'

import { workflowLabel } from '../core/labels'
import { useEscape } from '../core/keyboard'
import {
  acceptDraft,
  type AuthorChange,
  type AuthorDraft,
  draftWorkflow,
  type LocalModelServer,
} from '../liveClient'
import { useLive } from '../liveStore'
import type { StepIconName } from '../core/steps'
import { useModelChoices } from '../modelSelection'
import { StepIcon } from './StepIcon'
import { WorkspaceDialog } from './WorkspaceDialog'

// Enough for a large workflow and its retries. The server stops there.
const MAX_TOKENS = 30000
const MODEL_KEY = 'wee.assistant-model'
const ADD_PROVIDER = 'add'

function savedModel(): { provider: string; model: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(MODEL_KEY) ?? '')
    if (saved.provider && saved.model) return saved
  } catch {
    // Nothing saved yet.
  }
  return { provider: 'openai', model: 'gpt-4.1' }
}

export interface AssistantWorkflow {
  name: string
  /** Unset while the workflow is not saved in the workspace. */
  libraryId?: string
  /** The step selected on the canvas; a request changes only this step. */
  step?: { id: string; icon: StepIconName }
}

interface Turn {
  id: number
  text: string
  /** What it was asked to change, in the words shown when it was sent. */
  target: string
  stepId?: string
  result?: AuthorDraft
  error?: string
  outcome?: 'saved' | 'discarded' | 'stopped'
}

// Suggestions fill the message box. They never send: a request spends tokens.
interface Idea {
  label: string
  text: string
}
const newIdeas: Idea[] = [
  {
    label: 'Classify an issue',
    text: 'Read a GitHub issue file, classify it as bug, feature or docs, and save the label to a file.',
  },
  {
    label: 'Review a diff',
    text: 'Read a git diff, list the risky changes with their file and reason, and write a summary file.',
  },
  {
    label: 'Explain test failures',
    text: 'Run the tests, explain each failure in plain words, and save a report.',
  },
]
const workflowIdeas: Idea[] = [
  {
    label: 'Write success criteria',
    text: 'Write success criteria for every AI step.',
  },
  {
    label: 'Sharpen instructions',
    text: 'Rewrite the instructions of every AI step to be specific and short.',
  },
  {
    label: 'Add a checking step',
    text: 'Add an AI step that checks the result before the last step.',
  },
  {
    label: 'Lower the cost',
    text: 'Use a cheaper model where the task is simple.',
  },
]
const aiStepIdeas: Idea[] = [
  {
    label: 'Write success criteria',
    text: 'Write success criteria a person can check by reading the output.',
  },
  {
    label: 'Sharpen instructions',
    text: 'Rewrite the instructions to be specific and short.',
  },
  { label: 'Stricter output', text: 'Make the output format stricter.' },
]
const toolStepIdeas: Idea[] = [
  { label: 'Change this step', text: 'Change what this step does: ' },
  {
    label: 'Explain its output',
    text: 'Add an AI step after this one that explains its output.',
  },
]

/** scoped limits a request to one step, in the words the model receives. */
function scoped(text: string, stepId?: string) {
  return stepId ? `Change only what the step "${stepId}" needs. ${text}` : text
}

// AssistantPanel is AI authoring beside the work (REQ-AUTHOR-01..05, ADR 0024):
// the person asks for a workflow or a change, reads what would change, keeps
// refining the unsaved draft, and only Save writes anything. Nothing runs.
export function AssistantPanel({
  open,
  focusRequest = 0,
  workflow,
  localServers,
  onClearStep,
  onSaved,
  onOpen,
  onClose,
  onOpenSettings,
  beforeRevise,
}: {
  open: boolean
  /** Changes each time the person asks for the assistant, to focus the message. */
  focusRequest?: number
  /** The open workflow, from every view. Unset when none is open. */
  workflow?: AssistantWorkflow
  localServers: LocalModelServer[]
  onClearStep: () => void
  onSaved: (libraryId: string) => Promise<unknown>
  onOpen: () => void
  onClose: () => void
  onOpenSettings: () => void
  /** Saves pending canvas edits, so a revision starts from what is on screen. */
  beforeRevise?: () => Promise<unknown>
}) {
  const formId = useId()
  const serverUrl = useLive((s) => s.serverUrl)
  const [chosen, setChosen] = useState(savedModel)
  const choices = useModelChoices(serverUrl, open, localServers, chosen)
  const [text, setText] = useState('')
  const [startNew, setStartNew] = useState(false)
  const [busy, setBusy] = useState<'drafting' | 'saving' | null>(null)
  const [seconds, setSeconds] = useState(0)
  const [viewing, setViewing] = useState(false)
  // One conversation per workflow, so switching tabs keeps an unsaved draft.
  const [threads, setThreads] = useState<Record<string, Turn[]>>({})
  const nextId = useRef(0)
  const input = useRef<HTMLTextAreaElement>(null)
  const latest = useRef<HTMLElement>(null)
  const request = useRef<AbortController>(null)

  // Esc stops a draft being written; otherwise it puts the assistant away.
  useEscape(open, () => {
    if (busy === 'drafting') request.current?.abort()
    else onClose()
  })

  const libraryId = startNew ? undefined : workflow?.libraryId
  const step = libraryId ? workflow?.step : undefined
  const thread = JSON.stringify([serverUrl, libraryId ?? null])
  const turns = threads[thread] ?? []
  const pending = turns.findLast((t) => t.result?.draft && !t.outcome)

  useEffect(() => {
    // It is still sliding in: scrolling to it would push the page aside.
    if (open && focusRequest > 0) input.current?.focus({ preventScroll: true })
  }, [focusRequest, open])

  useEffect(() => {
    if (busy !== 'drafting') return
    const timer = window.setInterval(() => setSeconds((n) => n + 1), 1000)
    return () => window.clearInterval(timer)
  }, [busy])

  // Reading starts at the request, not at the end of a long review.
  useEffect(() => {
    latest.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [turns.length, busy])

  function update(key: string, id: number, patch: Partial<Turn>) {
    setThreads((all) => ({
      ...all,
      [key]: (all[key] ?? []).map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }))
  }

  async function send() {
    const description = text.trim()
    if (busy || !description) return
    const id = nextId.current++
    const from = pending?.result
    setThreads((all) => ({
      ...all,
      [thread]: [
        ...turns,
        {
          id,
          text: description,
          stepId: step?.id,
          target: step
            ? `${workflowLabel(step.id)} in ${workflow?.name}`
            : libraryId
              ? (workflow?.name ?? '')
              : 'New workflow',
        },
      ],
    }))
    setText('')
    setBusy('drafting')
    setSeconds(0)
    const abort = new AbortController()
    request.current = abort
    try {
      if (libraryId && !from) await beforeRevise?.()
      const result = await draftWorkflow(
        serverUrl,
        {
          description: scoped(description, step?.id),
          ...chosen,
          maxTokens: MAX_TOKENS,
          libraryId,
          draft: from?.draft,
          baseHash: from?.baseHash,
        },
        abort.signal,
      )
      update(thread, id, { result })
    } catch (e) {
      update(
        thread,
        id,
        abort.signal.aborted ? { outcome: 'stopped' } : { error: message(e) },
      )
      setText(description)
    } finally {
      setBusy(null)
    }
  }

  async function save(turn: Turn) {
    if (!turn.result || busy) return
    setBusy('saving')
    setViewing(false)
    update(thread, turn.id, { error: undefined })
    try {
      const entry = await acceptDraft(serverUrl, turn.result, libraryId)
      const key = JSON.stringify([serverUrl, entry.id])
      // A new workflow keeps its conversation once it has a place to live.
      setThreads((all) => {
        const saved = (all[thread] ?? []).map((t) =>
          t.id === turn.id ? { ...t, outcome: 'saved' as const } : t,
        )
        return key === thread
          ? { ...all, [key]: saved }
          : { ...all, [thread]: [], [key]: saved }
      })
      setStartNew(false)
      await onSaved(entry.id)
    } catch (e) {
      update(thread, turn.id, { error: message(e) })
    } finally {
      setBusy(null)
    }
  }

  function discard() {
    setViewing(false)
    // An earlier draft must not come back once the latest is discarded.
    setThreads((all) => ({
      ...all,
      [thread]: (all[thread] ?? []).map((t) =>
        t.result && !t.outcome ? { ...t, outcome: 'discarded' } : t,
      ),
    }))
  }

  const ideas = !libraryId
    ? newIdeas
    : !step
      ? workflowIdeas
      : step.icon === 'ai'
        ? aiStepIdeas
        : toolStepIdeas

  // Save and Discard, under the summary and in the full view.
  function actions(turn: Turn, canView = false) {
    return (
      <div className="draft-actions">
        {canView && Boolean(turn.result?.changes?.length) && (
          <button
            type="button"
            className="btn assistant-view"
            onClick={() => setViewing(true)}
          >
            See changes
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy !== null}
          onClick={discard}
        >
          Discard
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy !== null || Boolean(turn.result?.problems?.length)}
          onClick={() => void save(turn)}
        >
          {busy === 'saving'
            ? 'Saving…'
            : libraryId
              ? `Save to ${workflow?.name}`
              : 'Create workflow'}
        </button>
      </div>
    )
  }

  return (
    <>
    {!open && (
      <button type="button" className="assistant-tab" onClick={onOpen}>
        <span>
          <SparkIcon />
          {busy === 'drafting'
            ? 'AI is writing…'
            : pending
              ? 'Review AI draft'
              : 'Ask AI'}
        </span>
      </button>
    )}
    {/* It stays mounted, so it can slide both ways and keep a message. */}
    <aside
      id="ai-assistant"
      className="assistant"
      aria-label="AI assistant"
      data-open={open}
      inert={!open}
      aria-hidden={!open}
    >
      {viewing && pending?.result && (
        <WorkspaceDialog
          title="Changes in this draft"
          description="Nothing is saved until you choose to, and nothing runs."
          onClose={() => setViewing(false)}
        >
          <Changes result={pending.result} />
          <div className="dialog-footer">{actions(pending)}</div>
        </WorkspaceDialog>
      )}
      <header className="assistant-header">
        <h2>
          <SparkIcon /> AI assistant
        </h2>
        {turns.length > 0 && (
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label="New conversation"
            title={
              pending
                ? 'Save or discard the draft first'
                : 'New conversation'
            }
            disabled={busy !== null || Boolean(pending)}
            onClick={() => {
              setThreads((all) => ({ ...all, [thread]: [] }))
              input.current?.focus()
            }}
          >
            <LineIcon d="M7.5 3H3.5v9.5H13V8.5M6.5 9.5v-2l5.6-5.6 2 2-5.6 5.6z" />
          </button>
        )}
        <button
          type="button"
          className="toolbar-icon-button"
          aria-label="Hide"
          title="Hide"
          onClick={onClose}
        >
          <LineIcon d="m4 4 8 8m0-8-8 8" />
        </button>
      </header>

      <div
        className="assistant-thread"
        data-empty={turns.length === 0}
        aria-live="polite"
      >
        {turns.length === 0 && (
          <div className="assistant-intro">
            <h3>
              {!libraryId
                ? 'What should the workflow do?'
                : step
                  ? `What should change in ${workflowLabel(step.id)}?`
                  : `What should change in ${workflow?.name}?`}
            </h3>
            <p>
              {step
                ? step.icon === 'ai'
                  ? 'Its instructions, success criteria, answer format or model.'
                  : 'What it does, or a step before or after it.'
                : libraryId
                  ? 'Steps, instructions, success criteria, answer format, models or limits.'
                  : 'Describe it, and AI writes the steps, instructions, success criteria and limits.'}
            </p>
          </div>
        )}
        {turns.map((turn, i) => (
          <article
            key={turn.id}
            ref={i === turns.length - 1 ? latest : undefined}
            className="assistant-turn"
          >
            <p className="assistant-request">
              <span>{turn.target}</span>
              {turn.text}
            </p>
            {turn.result && (
              <Reply result={turn.result} stepId={turn.stepId}>
                {turn === pending && actions(turn, true)}
              </Reply>
            )}
            {turn.error && (
              <p role="alert" className="dialog-message dialog-error">
                {turn.error}
              </p>
            )}
            {turn.outcome && (
              <p className="assistant-meta">
                {turn.outcome === 'saved'
                  ? 'Saved as a new version. Nothing ran.'
                  : turn.outcome === 'discarded'
                    ? 'Discarded. Nothing was saved.'
                    : 'Stopped. Nothing changed.'}
              </p>
            )}
          </article>
        ))}
        {busy === 'drafting' && <Working seconds={seconds} />}
      </div>

      <form
        className="assistant-composer"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        {!busy && !pending && (
          <ul
            className="assistant-ideas"
            data-compact={turns.length > 0}
            aria-label="Suggestions"
          >
            {ideas.map((idea) => (
              <li key={idea.label}>
                <button
                  type="button"
                  title={idea.text}
                  onClick={() => {
                    setText(idea.text)
                    input.current?.focus()
                  }}
                >
                  {idea.label}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="assistant-box">
          <Target
            workflow={workflow}
            scope={!libraryId ? 'new' : step ? 'step' : 'workflow'}
            drafted={Boolean(pending)}
            disabled={busy !== null}
            onChange={(scope) => {
              setStartNew(scope === 'new')
              if (scope === 'workflow') onClearStep()
            }}
          />
          <label className="sr-only" htmlFor={`${formId}-text`}>
            Describe the process or the change
          </label>
          <textarea
            ref={input}
            id={`${formId}-text`}
            rows={2}
            value={text}
            placeholder={
              pending
                ? 'Ask for another change to this draft'
                : libraryId
                  ? 'Ask for a change'
                  : 'Describe the workflow'
            }
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && busy === 'drafting') {
                e.preventDefault()
                request.current?.abort()
              }
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault()
                void send()
              }
            }}
          />
          <div className="assistant-bar">
            <select
              aria-label="Model that writes the draft"
              title="The model that writes the draft. Each AI step keeps its own."
              value={JSON.stringify([chosen.provider, chosen.model])}
              disabled={busy !== null}
              onChange={(e) => {
                if (e.target.value === ADD_PROVIDER) {
                  onOpenSettings()
                  return
                }
                const [provider, model] = JSON.parse(e.target.value) as string[]
                setChosen({ provider, model })
                localStorage.setItem(
                  MODEL_KEY,
                  JSON.stringify({ provider, model }),
                )
              }}
            >
              {choices.map((group) => (
                <optgroup key={group.id} label={group.label}>
                  {group.models.map((m) => (
                    <option key={m} value={JSON.stringify([group.id, m])}>
                      {m}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={ADD_PROVIDER}>Add a model provider…</option>
            </select>
            {busy === 'drafting' ? (
              <button
                key="stop"
                type="button"
                className="assistant-submit"
                aria-label="Stop"
                title="Stop (Esc)"
                onClick={() => request.current?.abort()}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" />
                </svg>
              </button>
            ) : (
              <button
                key="send"
                type="submit"
                className="assistant-submit"
                aria-label="Send"
                title="Send"
                disabled={busy !== null || !text.trim()}
              >
                <LineIcon d="M8 13V3.5M3.8 7.5 8 3.3l4.2 4.2" />
              </button>
            )}
          </div>
        </div>
        <p className="assistant-note">
          AI can be wrong. Nothing is saved until you review it.
        </p>
      </form>
    </aside>
    </>
  )
}

function message(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M7 1.5 8.6 6 13 7.5 8.6 9 7 13.5 5.4 9 1 7.5 5.4 6zM13 10.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
    </svg>
  )
}

function LineIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

type Scope = 'step' | 'workflow' | 'new'
const scopes: Record<Scope, string> = {
  step: 'This step',
  workflow: 'Whole workflow',
  new: 'New workflow',
}

// Target says by name what the next request changes, before it is sent, and
// what stays as it is.
function Target({
  workflow,
  scope,
  drafted,
  disabled,
  onChange,
}: {
  workflow?: AssistantWorkflow
  scope: Scope
  drafted: boolean
  disabled: boolean
  onChange: (scope: Scope) => void
}) {
  const id = useId()
  const icon = scope === 'step' ? (workflow?.step?.icon ?? 'tool') : 'tool'
  return (
    <div className="assistant-target" role="group" aria-label="What this request changes">
      <p aria-live="polite">
        <StepIcon name={icon} />
        <span>
          {scope === 'new' ? (
            <>
              Creates a <strong>new workflow</strong>
            </>
          ) : (
            <>
              Changes{' '}
              <strong>
                {scope === 'step' && workflow?.step
                  ? workflowLabel(workflow.step.id)
                  : workflow?.name}
              </strong>
            </>
          )}
          <small>
            {drafted
              ? 'Continues the draft above, which is not saved yet.'
              : scope === 'step'
                ? `One step of ${workflow?.name}.`
                : scope === 'workflow'
                  ? 'Any of its steps can change.'
                  : !workflow
                    ? 'No workflow is open.'
                    : workflow.libraryId
                      ? `${workflow.name} stays as it is.`
                      : `${workflow.name} is not saved yet, so AI cannot change it.`}
          </small>
        </span>
      </p>
      {workflow?.libraryId && (
        <div role="radiogroup" aria-label="What to change">
          {(Object.keys(scopes) as Scope[])
            .filter((s) => s !== 'step' || workflow.step)
            .map((s) => (
              <label key={s}>
                <input
                  type="radio"
                  name={id}
                  checked={scope === s}
                  disabled={disabled}
                  onChange={() => onChange(s)}
                />
                {scopes[s]}
              </label>
            ))}
        </div>
      )}
    </div>
  )
}

// Working shows that the request is alive. The seconds are real; the model
// reports no progress, so there is no percentage to show.
function Working({ seconds }: { seconds: number }) {
  return (
    <div className="assistant-working">
      <SparkIcon />
      <p role="status">Writing the draft…</p>
      <span aria-hidden="true">{seconds}s</span>
    </div>
  )
}

/** grouped collects changes under the step they belong to: an AI step's
 *  definition and the step itself are one thing to the person reading. */
function grouped(result: AuthorDraft) {
  const nodes = result.draft?.workflow.nodes ?? []
  const groups = new Map<string, AuthorChange[]>()
  for (const c of result.changes ?? []) {
    let title = c.target[0].toUpperCase() + c.target.slice(1)
    if (c.target === 'edges') title = 'Order of the steps'
    if (c.target.startsWith('node ')) title = workflowLabel(c.target.slice(5))
    if (c.target.startsWith('worker ')) {
      const ref = c.target.slice(7)
      const step = nodes.find((n) => n.worker === ref)
      title = step ? workflowLabel(step.id) : ref
    }
    groups.set(title, [...(groups.get(title) ?? []), c])
  }
  return [...groups]
}

const concerns = {
  tool: 'Tool',
  approval: 'Approval',
  model: 'Model',
}

/** plain says a change without the definition's own key names. */
function plain(c: AuthorChange) {
  const detail = (c.detail ?? '')
    .replace(/maxCostUsd ([\d.e+-]+)/g, 'up to $$$1')
    .replace(/maxTokens (\d+)/g, '$1 tokens')
    .replace(/maxDurationMs (\d+)/g, (_, ms) => `${Number(ms) / 1000}s`)
    .replace(/maxRetriesPerNode (\d+)/g, (_, n) =>
      n === '1' ? '1 retry per step' : `${n} retries per step`,
    )
    .replace(/(\d+) (edge|input)\(s\)/g, (_, n, what) => {
      const word = what === 'edge' ? 'connection' : 'input'
      return `${n} ${word}${n === '1' ? '' : 's'}`
    })
  // The budget is its own heading.
  const label =
    c.concern && c.concern !== 'budget' ? `${concerns[c.concern]}: ` : ''
  return `${label}${detail || c.op}`
}

// Reply is the model's turn: one sentence, then the draft with each step that
// changes. Budget, tool, approval and model changes are always spelled out
// (REQ-AUTHOR-02).
function Reply({
  result,
  stepId,
  children,
}: {
  result: AuthorDraft
  /** Set when the request was about one step. */
  stepId?: string
  children: ReactNode
}) {
  const p = result.provenance
  const groups = grouped(result)
  const problems = result.problems ?? []
  // The step is a request to the model, not a limit WEE can enforce.
  const beyond = stepId
    ? groups.map(([title]) => title).filter((title) => title !== workflowLabel(stepId))
    : []
  return (
    <div className="assistant-review">
      <p>
        {problems.length > 0
          ? 'This draft cannot be saved yet. Ask for a fix, or discard it.'
          : groups.length === 0
            ? 'This draft changes nothing.'
            : `Here is a draft. It changes ${groups.length === 1 ? '1 part' : `${groups.length} parts`} of the workflow.`}
      </p>
      {problems.length > 0 && (
        <section aria-label="Problems" className="assistant-problems">
          <h3>Fix these before saving</h3>
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </section>
      )}
      {(groups.length > 0 || children) && (
        <div className="assistant-draft">
          {beyond.length > 0 && (
            <p className="permission assistant-beyond">
              You asked about {workflowLabel(stepId!)}. This draft also changes:{' '}
              {beyond.join(', ')}.
            </p>
          )}
          {groups.length > 0 && (
            <dl>
              {groups.map(([title, changes]) => {
                const texts = changes.filter((c) => c.before || c.after)
                return (
                  <div key={title}>
                    <dt>{title}</dt>
                    <dd>
                      {texts.length > 0 && (
                        <p>
                          {texts[0].op === 'added' ? 'New ' : 'Changed '}
                          {texts.map((c) => c.detail).join(', ')}
                        </p>
                      )}
                      {changes
                        .filter((c) => !c.before && !c.after)
                        .map((c, i) => (
                          <p key={i}>{plain(c)}</p>
                        ))}
                    </dd>
                  </div>
                )
              })}
            </dl>
          )}
          {children}
        </div>
      )}
      <p className="assistant-meta">
        {`${p.model}, ${(p.inputTokens + p.outputTokens).toLocaleString('en')} tokens, $${p.costUsd.toFixed(4)}`}
        {p.attempts > 1 ? `, ${p.attempts} attempts` : ''}
      </p>
    </div>
  )
}

function Changes({ result }: { result: AuthorDraft }) {
  return (
    <div className="dialog-content assistant-changes">
      {grouped(result).map(([title, changes]) => (
        <section key={title} aria-label={title}>
          <h3>{title}</h3>
          {changes
            .filter((c) => !c.before && !c.after)
            .map((c, i) => (
              <p key={i}>{plain(c)}</p>
            ))}
          {changes
            .filter((c) => c.before || c.after)
            .map((c) => (
              <TextChange key={c.detail} change={c} />
            ))}
        </section>
      ))}
    </div>
  )
}

// TextChange shows the words themselves, before and after.
function TextChange({ change }: { change: AuthorChange }) {
  const before = change.before ?? []
  const after = change.after ?? []
  const name = change.detail ?? ''
  const isSchema = name === 'output format'
  const show = (line: string) =>
    isSchema ? <pre>{JSON.stringify(JSON.parse(line), null, 2)}</pre> : line
  return (
    <div className="assistant-text">
      <h4>{name[0]?.toUpperCase() + name.slice(1)}</h4>
      <div data-compare={before.length > 0}>
        {before.length > 0 && (
          <div>
            <span>Before</span>
            {before.map((line) =>
              after.includes(line) ? (
                <p key={line}>{show(line)}</p>
              ) : (
                <del key={line}>{show(line)}</del>
              ),
            )}
          </div>
        )}
        <div>
          {before.length > 0 && <span>After</span>}
          {after.length === 0 && <p className="token-muted">Removed</p>}
          {after.map((line) =>
            before.includes(line) ? (
              <p key={line}>{show(line)}</p>
            ) : (
              <ins key={line}>{show(line)}</ins>
            ),
          )}
        </div>
      </div>
      {name === 'success criteria' && (
        <p className="token-muted">
          The model is told to meet these. WEE itself checks only the output
          format.
        </p>
      )}
    </div>
  )
}
