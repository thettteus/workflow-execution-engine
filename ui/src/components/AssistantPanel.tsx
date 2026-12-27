import { deepEquals } from '@rjsf/utils'
import { memo, useEffect, useId, useRef, useState } from 'react'

import {
  dropSavedEdits,
  useFollowSelection,
  useOnScreen,
} from '../assistantContext'
import {
  ask,
  conversationOf,
  discard,
  edit,
  editDraft,
  message,
  pendingTurn,
  remove,
  save,
  show,
  startNew,
  stop,
  useAssistant,
  workingTurn,
  type Ask,
  type Conversation,
  type Turn,
} from '../assistantStore'
import { definitionChanges, withFile, type FileChange } from '../core/definitionChanges'
import { useEscape } from '../core/keyboard'
import { workflowLabel } from '../core/labels'
import { stepLook } from '../core/steps'
import { forgetPlace, useKeptScroll } from '../kept'
import type { Node, Worker } from '../core/model'
import type { AuthorChange, AuthorDraft, LocalModelServer } from '../liveClient'
import { useLive } from '../liveStore'
import { useModelChoices } from '../modelSelection'
import { recheckWorkers, useWorker } from '../workerModels'
import { AssistantTrace } from './AssistantTrace'
import { ChangesDialog } from './ChangesDialog'
import { ConfirmDialog } from './ConfirmDialog'
import { DraftStep } from './DraftStep'
import { when } from './eval/shared'
import { Icon } from './Icon'
import { Menu } from './Menu'
import { StepIcon } from './StepIcon'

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
const unwrittenStepIdeas: Idea[] = [
  {
    label: 'Sum up',
    text: 'Sum up what the step before it returns, in at most five sentences.',
  },
  {
    label: 'Check',
    text: 'Check what the step before it returns. Say whether it is right and what is missing.',
  },
  {
    label: 'Choose a label',
    text: 'Choose one label for what the step before it returns: bug, feature or docs.',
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

/** AI authoring beside the work (REQ-AUTHOR-01..08, ADR 0024): the person asks
 *  for a workflow or a change, watches it being made, reads and corrects what
 *  would change, and only Save writes anything. Nothing runs. The conversations
 *  live in assistantStore, so nothing done elsewhere loses one. */
export function AssistantPanel({
  open,
  focusRequest = 0,
  workflow,
  localServers,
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
  const [viewing, setViewing] = useState(false)
  const [sinceSaved, setSinceSaved] = useState(false)
  const [deleting, setDeleting] = useState<Conversation>()
  const input = useRef<HTMLTextAreaElement>(null)
  const { nodes, run, edits } = useOnScreen()
  useFollowSelection(serverUrl)

  const saved = workflow?.libraryId
  const besides = useAssistant((s) => s.besides)
  const libraryId = saved === besides ? undefined : saved
  const c = useAssistant((s) => conversationOf(s, serverUrl, libraryId))
  // Each conversation is read from its last request on.
  const place = `conversation ${c?.id}`
  const thread = useKeptScroll<HTMLDivElement>(place, true, true)
  const all = useAssistant((s) => s.conversations)
  const turns = c?.turns ?? []
  const last = turns.at(-1)
  const working = workingTurn(c)
  const pending = pendingTurn(c)
  const step = libraryId ? nodes.find((n) => n.id === c?.step) : undefined
  const text = c?.text ?? ''
  // A step nobody has written yet, on screen or in the draft.
  const unwritten = useWorker(step?.worker) === null && !pending
  // A step without a model is not complete: only a request about it can use it.
  const newEdits = libraryId
    ? edits.filter(
        (e) =>
          !pending?.carries?.includes(e.worker) &&
          (e.worker.model.model || e.step === step?.id),
      )
    : []
  const past = all
    .filter(
      (o) =>
        o.server === serverUrl && o.libraryId === libraryId && o.turns.length > 0,
    )
    .sort((a, b) => b.at - a.at)

  // Esc stops a draft being written; otherwise it puts the assistant away.
  useEscape(open, () => {
    if (working) stop(working)
    else onClose()
  })

  // Asked for, it is ready to write in. Coming back by itself, when the panel
  // before it closes, it takes no focus.
  const answered = useRef(0)
  useEffect(() => {
    if (!open || answered.current === focusRequest) return
    answered.current = focusRequest
    input.current?.focus({ preventScroll: true })
  }, [focusRequest, open])

  const write = (change: Partial<Conversation>) =>
    edit(serverUrl, libraryId, () => change)

  function send(request: string, more: Partial<Ask> = {}) {
    const words = request.trim()
    if (working || !words) return
    const about = 'step' in more ? more.step : step?.id
    const left = c?.without ?? []
    forgetPlace(place)
    void ask(serverUrl, libraryId, {
      text: words,
      target: !libraryId
        ? 'New workflow'
        : about
          ? workflowLabel(about)
          : 'The whole workflow',
      step: about,
      model: chosen,
      context:
        libraryId && run && !left.includes('run')
          ? [{ name: run.label, content: run.note(about) }]
          : [],
      edits: left.includes('edits') ? [] : newEdits,
      before: libraryId ? beforeRevise : undefined,
      ...more,
    })
  }

  /** Puts a request back in the message box, before what is written there. */
  function takeBack(turn: Turn) {
    edit(serverUrl, libraryId, (own) => ({
      text: [turn.text, own.text.trim()].filter(Boolean).join('\n\n'),
      step: turn.step,
      turns: own.turns.filter((t) => t.id !== turn.id),
    }))
    input.current?.focus()
  }

  async function keep() {
    if (!c || !pending) return
    setViewing(false)
    if (libraryId) await beforeRevise?.()
    const id = await save(c)
    if (!id) return
    dropSavedEdits(pending.carries)
    recheckWorkers()
    useAssistant.setState({ besides: undefined })
    await onSaved(id)
  }

  /** The saved version changed under this draft: asks for the same things from
   *  how it is now. */
  function askAgain() {
    if (!c || !pending) return
    const from =
      turns.findLastIndex((t) => t.outcome === 'saved' || t.outcome === 'discarded') + 1
    const asked = turns
      .slice(from)
      .filter((t) => t === pending || t.outcome === 'replaced')
      .map((t) => t.text)
    discard(c)
    send(asked.join('\n\n'), { step: pending.step })
  }

  const ideas = !libraryId
    ? newIdeas
    : !step
      ? workflowIdeas
      : unwritten
        ? unwrittenStepIdeas
        : step.worker
          ? aiStepIdeas
          : toolStepIdeas

  // Save and Discard, over the message box and in the full view.
  const saves = libraryId ? `Save to ${workflow?.name}` : 'Create workflow'
  const actions = pending && c && (
    <>
      <button
        type="button"
        className="btn"
        disabled={pending.outcome === 'saving'}
        onClick={() => {
          setViewing(false)
          discard(c)
        }}
      >
        <Icon name="trash" />
        Discard
      </button>
      <button
        type="button"
        className="btn btn-primary"
        aria-label={pending.outcome === 'saving' ? undefined : saves}
        title={saves}
        disabled={
          pending.outcome === 'saving' ||
          working !== undefined ||
          Boolean(pending.result?.problems?.length)
        }
        onClick={() => void keep()}
      >
        <Icon name="save" />
        {pending.outcome === 'saving' ? 'Saving…' : libraryId ? 'Save' : 'Create'}
      </button>
    </>
  )

  /** What can be done about a request that did not end in a draft. */
  function next(turn: Turn) {
    if (working || (turn !== last && turn !== pending)) return null
    if (turn.state !== 'done')
      return (
        <div className="assistant-next">
          <button
            type="button"
            className="btn"
            onClick={() => send(turn.text, { step: turn.step, again: turn })}
          >
            <Icon name="refresh" />
            Try again
          </button>
          <button type="button" className="btn" onClick={() => takeBack(turn)}>
            <Icon name="edit" />
            Edit
          </button>
          {turn.state === 'failed' && (
            <button type="button" className="btn" onClick={onOpenSettings}>
              <Icon name="settings" />
              Model settings
            </button>
          )}
        </div>
      )
    if (turn.conflict)
      return (
        <button type="button" className="btn" onClick={askAgain}>
          <Icon name="refresh" />
          Ask again from the saved version
        </button>
      )
    if (turn.result?.unchanged && turn.step)
      return (
        <button
          type="button"
          className="btn"
          onClick={() => send(turn.text, { step: undefined })}
        >
          <Icon name="expand" />
          Ask for the whole workflow
        </button>
      )
    if (turn === pending && turn.result?.problems?.length)
      return (
        <button
          type="button"
          className="btn"
          onClick={() =>
            send(`Fix these problems:\n${turn.result!.problems!.join('\n')}`, {
              step: turn.step,
            })
          }
        >
          <Icon name="ai" />
          Ask AI to fix them
        </button>
      )
    return null
  }

  return (
    <>
    {!open && (
      <button type="button" className="assistant-tab" onClick={onOpen}>
        <span>
          <SparkIcon />
          {working ? 'AI is writing…' : pending ? 'Review AI draft' : 'Ask AI'}
        </span>
      </button>
    )}
    {/* It stays mounted, so it comes back as it was left. */}
    <aside
      id="ai-assistant"
      className="assistant"
      aria-label="AI assistant"
      data-open={open}
      inert={!open}
      aria-hidden={!open}
    >
      {viewing && c && pending?.result?.draft && (
        <ChangesDialog
          title="Changes in this draft"
          description="Nothing is saved until you choose to, and nothing runs. Use Edit to correct the draft yourself."
          files={definitionChanges(
            (!sinceSaved && pending.follows) || pending.result.base || { workers: [] },
            pending.result.draft,
          )}
          compare={
            pending.follows && (
              <div className="segmented" role="group" aria-label="Compared with" data-arrows="x">
                <button
                  type="button"
                  aria-pressed={!sinceSaved}
                  onClick={() => setSinceSaved(false)}
                >
                  Since the draft before
                </button>
                <button
                  type="button"
                  aria-pressed={sinceSaved}
                  onClick={() => setSinceSaved(true)}
                >
                  {pending.result.base ? 'Since the saved version' : 'The whole draft'}
                </button>
              </div>
            )
          }
          onEdit={(name, words) => {
            try {
              editDraft(c, withFile(pending.result!.draft!, name, words))
            } catch (e) {
              return message(e)
            }
          }}
          onClose={() => setViewing(false)}
        >
          <div className="draft-actions">{actions}</div>
        </ChangesDialog>
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this conversation?"
          action="Delete"
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(undefined)}
        >
          {pendingTurn(deleting)
            ? 'Its messages and the draft that is not saved go away. Saved versions stay.'
            : 'Its messages go away. Saved versions stay.'}
        </ConfirmDialog>
      )}
      <header className="assistant-header">
        <h2>
          <SparkIcon />
          <span>
            AI assistant{' '}
            <small title={libraryId && workflow?.name}>
              {libraryId ? workflow?.name : 'New workflow'}
            </small>
          </span>
        </h2>
        <button
          type="button"
          className="btn assistant-new"
          title="Start a new conversation. This one stays in the history."
          onClick={() => {
            startNew(serverUrl, libraryId)
            input.current?.focus()
          }}
        >
          <Icon name="plus" />
          New
        </button>
        {past.length > 0 && (
          <Menu
            label={`Conversations about ${libraryId ? workflow?.name : 'new workflows'}`}
            icon="history"
            items={[
              ...past.map((o) => ({
                label: o.turns[0].text,
                detail: `${when(new Date(o.at).toISOString())}${
                  workingTurn(o)
                    ? ', AI is writing'
                    : pendingTurn(o)
                      ? ', draft not saved'
                      : ''
                }`,
                icon: o === c ? ('check' as const) : undefined,
                onSelect: () => show(o),
              })),
              ...(c && last
                ? [
                    {
                      label: 'Delete this conversation',
                      icon: 'trash' as const,
                      danger: true,
                      onSelect: () => setDeleting(c),
                    },
                  ]
                : []),
            ]}
          />
        )}
        <button
          type="button"
          className="toolbar-icon-button"
          aria-label="Hide"
          title="Hide (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>

      <div
        key={place}
        {...thread}
        className="assistant-thread"
        data-empty={turns.length === 0}
      >
        {turns.length === 0 && (
          <div className="assistant-intro">
            <h3>
              {!libraryId
                ? 'What should the workflow do?'
                : unwritten
                  ? `What should ${workflowLabel(step!.id)} do?`
                  : `What should change in ${step ? workflowLabel(step.id) : workflow?.name}?`}
            </h3>
            <p>
              {step
                ? step.worker
                  ? unwritten
                    ? 'Say it in your words, and AI writes its instructions, rules, answer and success criteria.'
                    : 'Its instructions, success criteria, answer format or model.'
                  : 'What it does and what it works on.'
                : libraryId
                  ? 'Steps, instructions, success criteria, answer format, models or limits.'
                  : 'Describe it, and AI writes the steps, instructions, success criteria and limits.'}
            </p>
          </div>
        )}
        {turns.map((turn) => (
          <article key={turn.id} className="assistant-turn">
            <p className="assistant-request">
              <span title={turn.target}>{turn.target}</span>
              {turn.text}
            </p>
            <AssistantTrace turn={turn} />
            {turn.partial?.reply && <p>{turn.partial.reply}</p>}
            {turn.result && (
              <Reply turn={turn} result={turn.result} waits={turn === pending} />
            )}
            {turn.error && (
              <p role="alert" className="dialog-message dialog-error">
                {turn.error}
              </p>
            )}
            {next(turn)}
          </article>
        ))}
      </div>

      <form
        className="assistant-composer"
        onSubmit={(e) => {
          e.preventDefault()
          if (working || !text.trim()) return
          write({ text: '' })
          send(text)
        }}
      >
        {turns.length === 0 && !text && (
          <ul className="assistant-ideas" aria-label="Suggestions">
            {ideas.map((idea) => (
              <li key={idea.label}>
                <button
                  type="button"
                  title={idea.text}
                  onClick={() => {
                    write({ text: idea.text })
                    input.current?.focus()
                  }}
                >
                  {idea.label}
                </button>
              </li>
            ))}
          </ul>
        )}
        {actions && (
          <div
            className="draft-actions assistant-decide"
            role="group"
            aria-label="Draft, not saved yet"
          >
            <button
              type="button"
              className="btn assistant-view"
              onClick={() => setViewing(true)}
            >
              <Icon name="view" />
              See changes
            </button>
            {actions}
          </div>
        )}
        <div className="assistant-box">
          <div className="assistant-target">
            <StepIcon name={step ? stepLook(step).icon : 'tool'} />
            <div>
              <label>
                {!libraryId ? 'Creates' : unwritten ? 'Writes' : 'Changes'}
                <select
                  aria-label="What this request changes"
                  aria-describedby={`${formId}-rest`}
                  value={!libraryId ? 'new' : step ? `step ${step.id}` : 'all'}
                  onChange={({ target: { value } }) => {
                    useAssistant.setState({
                      besides: value === 'new' ? saved : undefined,
                    })
                    if (value !== 'new')
                      edit(serverUrl, saved, () => ({
                        step: value === 'all' ? undefined : value.slice(5),
                      }))
                  }}
                >
                  {saved && (
                    <>
                      <option value="all">{`all of ${workflow?.name}`}</option>
                      <optgroup label="Only one step">
                        {nodes.map(({ id }) => (
                          <option key={id} value={`step ${id}`}>
                            {workflowLabel(id)}
                          </option>
                        ))}
                      </optgroup>
                    </>
                  )}
                  <option value="new">a new workflow</option>
                </select>
              </label>
              <small id={`${formId}-rest`}>
                {pending
                  ? 'Continues the draft above.'
                  : step
                    ? 'The rest stays as it is.'
                    : libraryId
                      ? 'Any of its steps can change.'
                      : !workflow
                        ? 'No workflow is open.'
                        : saved
                          ? 'The open workflow stays as it is.'
                          : 'The open workflow is not saved yet, so AI cannot change it.'}
              </small>
            </div>
            {step && (
              <button
                type="button"
                className="toolbar-icon-button"
                aria-label="Change the whole workflow instead"
                title="Change the whole workflow instead"
                onClick={() => write({ step: undefined })}
              >
                <Icon name="close" />
              </button>
            )}
          </div>
          {libraryId && (run || newEdits.length > 0) && (
            <div
              className="assistant-sends"
              role="group"
              aria-label="Also sent with the request"
            >
              {(
                [
                  ['run', run?.label],
                  [
                    'edits',
                    newEdits.length > 0 &&
                      `Unsaved edits: ${newEdits.map((e) => workflowLabel(e.step)).join(', ')}`,
                  ],
                ] as const
              ).map(([name, label]) => {
                if (!label) return null
                const left = c?.without.includes(name) ?? false
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={!left}
                    title={`${label}\n${
                      left
                        ? 'Not sent. Choose it to send it too.'
                        : 'Sent with the request. Choose it to leave it out.'
                    }`}
                    onClick={() =>
                      edit(serverUrl, libraryId, (own) => ({
                        without: left
                          ? own.without.filter((w) => w !== name)
                          : [...own.without, name],
                      }))
                    }
                  >
                    <Icon name={left ? 'plus' : 'check'} />
                    <span>{label}</span>
                  </button>
                )
              })}
            </div>
          )}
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
                : unwritten
                  ? 'Say what this step should do'
                  : libraryId
                    ? 'Ask for a change'
                    : 'Describe the workflow'
            }
            onChange={(e) => write({ text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && working) {
                e.preventDefault()
                stop(working)
              }
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <div className="assistant-bar">
            <select
              aria-label="Model that writes the draft"
              title="The model that writes the draft. Each AI step keeps its own."
              value={JSON.stringify([chosen.provider, chosen.model])}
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
            {working ? (
              <button
                key="stop"
                type="button"
                className="assistant-submit"
                aria-label="Stop"
                title="Stop (Esc)"
                onClick={() => stop(working)}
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
                title="Send (Enter)"
                disabled={!text.trim()}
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

interface Group {
  title: string
  changes: AuthorChange[]
  /** The step it is about. */
  node?: Node
  /** Its definition, for an AI step. */
  worker?: Worker
  /** The draft adds it, or writes it for the first time. */
  added?: boolean
  /** Whether it is the same as in the draft this one goes on from, when it was
   *  in there. */
  since?: 'same' | 'changed'
  /** What is different in the definition since the answer before this one, or
   *  since the saved version. */
  files: FileChange[]
}

/** grouped collects changes under the step they belong to: an AI step's
 *  definition and the step itself are one thing to the person reading. */
function grouped(result: AuthorDraft, follows?: AuthorDraft['draft']): Group[] {
  const { nodes = [] } = result.draft?.workflow ?? {}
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
  const written = (result.base?.workflow.nodes ?? []).filter(({ worker }) =>
    result.base?.workers.some((w) => `${w.id}@${w.version}` === worker),
  )
  return [...groups].map(([title, changes]) => {
    const node = nodes.find(({ id }) => workflowLabel(id) === title)
    const worker = definitionIn(result.draft, node?.id)
    const last = definitionIn(follows, node?.id)
    const before = last ?? definitionIn(result.base, node?.id)
    const files =
      worker && before ? definitionChanges({ workers: [before] }, { workers: [worker] }) : []
    // What a step reads can be set on the step, not in its definition.
    const same = files.length === 0 && deepEquals(stepIn(follows, node?.id), node)
    return {
      title,
      changes,
      node,
      worker,
      added: worker && !written.some((n) => n.id === node?.id),
      since: last && (same ? 'same' : 'changed'),
      files,
    }
  })
}

const stepIn = (bundle: AuthorDraft['draft'], step?: string) =>
  bundle?.workflow.nodes.find((n) => n.id === step)

/** The definition an AI step has in a draft or a saved version. */
function definitionIn(bundle: AuthorDraft['draft'], step?: string) {
  const ref = stepIn(bundle, step)?.worker
  return bundle?.workers.find((w) => `${w.id}@${w.version}` === ref)
}

/** What a draft does to an AI step, in a line. The rest is in its changes. */
function aboutStep({ added, since, changes }: Group) {
  const reworded = changes.filter((c) => c.before || c.after)
  const words = [
    added
      ? 'New AI step'
      : reworded.length > 0 &&
        `Changed ${reworded.map(({ detail = '' }) => texts[detail] ?? detail).join(', ')}`,
    ...(added ? [] : changes.filter((c) => !c.before && !c.after).map(plain)),
    since && (since === 'same' ? 'as in the draft before' : 'changed since the draft before'),
  ]
  return words.filter(Boolean).join(' · ')
}

/** The connections a revision adds and takes away, instead of how many exist. */
function moved({ base, draft }: AuthorDraft) {
  if (!base || !draft) return []
  const lines = ({ workflow }: typeof draft) =>
    workflow.edges.map((e) => `${workflowLabel(e.from)} → ${workflowLabel(e.to)}`)
  const before = lines(base)
  const after = lines(draft)
  return [
    ...after.filter((line) => !before.includes(line)).map((line) => `Adds ${line}`),
    ...before.filter((line) => !after.includes(line)).map((line) => `Removes ${line}`),
  ]
}

const concerns = {
  tool: 'Tool',
  approval: 'Approval',
  model: 'Model',
}

/** A step's texts, by the names its panel gives them. */
const texts: Record<string, string> = {
  constraints: 'rules',
  goal: 'goal of the answer',
  rules: 'rules for the answer',
  'output format': 'answer',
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

const outcomes: Partial<Record<NonNullable<Turn['outcome']>, string>> = {
  saved: 'Saved as a new version',
  discarded: 'Discarded',
  replaced: 'Continued by the next draft',
}

/** The model's turn: what it says, then the draft with each part that changes.
 *  Budget, tool, approval and model changes are always spelled out
 *  (REQ-AUTHOR-02). A draft already decided on is one line. Kept while the person
 *  types: it compares whole definitions. */
const Reply = memo(function Reply({
  turn,
  result,
  waits,
}: {
  turn: Turn
  result: AuthorDraft
  /** Its draft waits for the person to save or discard it. */
  waits: boolean
}) {
  const groups = grouped(result, turn.follows)
  const problems = result.problems ?? []
  const parts = `${groups.length} ${groups.length === 1 ? 'part' : 'parts'}`
  const steps = groups.filter(({ worker }) => worker).length
  const list = groups.length > 0 && (
    <div className="draft-parts">
      {groups.map((group) => {
        const { title, changes, node, worker, files } = group
        if (node && worker)
          return (
            <DraftStep
              key={title}
              node={node}
              worker={worker}
              edges={result.draft!.workflow.edges}
              about={aboutStep(group)}
              changes={files}
              open={waits && steps === 1}
            />
          )
        const order = changes[0].target === 'edges' ? moved(result) : []
        const reworded = changes.filter((c) => c.before || c.after)
        return (
          <section key={title}>
            <h4>{title}</h4>
            {reworded.length > 0 && (
              <p>
                {reworded[0].op === 'added' ? 'New ' : 'Changed '}
                {reworded
                  .map(({ detail = '' }) => texts[detail] ?? detail)
                  .join(', ')}
              </p>
            )}
            {order.length > 0
              ? order.map((line) => <p key={line}>{line}</p>)
              : changes
                  .filter((c) => !c.before && !c.after)
                  .map((c, i) => <p key={i}>{plain(c)}</p>)}
          </section>
        )
      })}
    </div>
  )
  return (
    <div className="assistant-review">
      <p>
        {result.reply ||
          (groups.length === 0
            ? 'This draft changes nothing.'
            : `Here is a draft. It changes ${parts} of the workflow.`)}
      </p>
      {problems.length > 0 && (
        <section aria-label="Problems" className="assistant-problems">
          <h3>This draft cannot be saved yet</h3>
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </section>
      )}
      {result.unchanged ? null : waits ? (
        <section className="assistant-draft" aria-label="Draft">
          <h3>
            <b>Draft</b>
            {result.provenance.edited
              ? 'With your corrections, not saved yet'
              : 'Not saved yet'}
          </h3>
          {list}
          {result.provenance.edited && (
            <p>
              {steps > 0 && 'AI steps are shown with your corrections. '}
              The rest of this list is what AI wrote. See changes has your corrections too.
            </p>
          )}
        </section>
      ) : (
        list && (
          <details className="assistant-draft assistant-past">
            <summary>
              {turn.outcome && outcomes[turn.outcome]}
              <small>{parts} changed</small>
            </summary>
            {list}
          </details>
        )
      )}
    </div>
  )
})
