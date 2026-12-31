import { deepEquals } from '@rjsf/utils'
import {
  createContext,
  memo,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'

import {
  dropSavedEdits,
  useFollowSelection,
  useOnScreen,
} from '../assistantContext'
import { keepNote, notesContext, saysNoMore, useNotes } from '../assistantNotes'
import {
  ask,
  askedFor,
  conversationOf,
  discard,
  edit,
  editDraft,
  editTurn,
  enqueue,
  message,
  openedBefore,
  pendingTurn,
  saidBefore,
  save,
  sendNow,
  show,
  startNew,
  stop,
  undo,
  unqueue,
  useAssistant,
  workingTurn,
  type Ask,
  type Conversation,
  type Extra,
  type StepTest,
  type Turn,
} from '../assistantStore'
import { testNote, told, waitsToTell } from '../assistantTests'
import { definitionChanges, withFile, type FileChange } from '../core/definitionChanges'
import { useEscape } from '../core/keyboard'
import { workflowLabel } from '../core/labels'
import { textHunks } from '../core/lineDiff'
import { mentions, type Known, type Piece } from '../core/mentions'
import { forgetPlace, useKeptScroll } from '../kept'
import type { Node, Worker } from '../core/model'
import {
  fetchSettings,
  saveSettings,
  type AuthorChange,
  type AuthorDraft,
  type LocalModelServer,
} from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { useModelGroups } from '../modelSelection'
import { recheckWorkers, useWorker } from '../workerModels'
import { AssistantHistory } from './AssistantHistory'
import { AssistantNotes } from './AssistantNotes'
import { AssistantSends } from './AssistantSends'
import { AssistantTests } from './AssistantTests'
import { AssistantTrace } from './AssistantTrace'
import { ChangesDialog } from './ChangesDialog'
import { DiffFiles } from './DiffView'
import { DraftStep } from './DraftStep'
import { when } from './eval/shared'
import { Icon } from './Icon'
import { Menu } from './Menu'
import { ProjectFile } from './ProjectFile'
import { VersionHistory } from './VersionHistory'

const noTurns: Turn[] = []
const none: ReturnType<typeof useNotes.getState>['notes'] = []
const MODEL_KEY = 'wee.assistant-model'
const ADD_PROVIDER = 'add'

/** The model of the last request, or none: a first one is never guessed. */
function savedModel(): { provider: string; model: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(MODEL_KEY) ?? '')
    if (saved.provider && saved.model) return saved
  } catch {
    // Nothing saved yet.
  }
  return { provider: '', model: '' }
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

/** Which model providers the person lets the assistant send what it opens in
 *  this project to (ADR 0032). It is saved with the project and starts empty; the
 *  server checks it too. Undefined until it is known. */
function useAssistantReads(server: string, enabled: boolean) {
  const revision = useLive((s) => s.settingsRevision)
  const [own, setOwn] = useState<{ server: string; reads: string[] }>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    if (!server || !enabled) return
    let live = true
    fetchSettings(server).then(
      ({ assistantReads = [] }) => live && setOwn({ server, reads: assistantReads }),
      () => {},
    )
    return () => {
      live = false
    }
  }, [server, enabled, revision])

  async function allow(provider: string, yes: boolean) {
    setError(undefined)
    try {
      const settings = await fetchSettings(server)
      const others = (settings.assistantReads ?? []).filter((p) => p !== provider)
      const reads = yes ? [...others, provider] : others
      await saveSettings(server, { ...settings, assistantReads: reads })
      setOwn({ server, reads })
      useLive.getState().settingsSaved()
    } catch (e) {
      setError(message(e))
    }
  }
  return { reads: own?.server === server ? own.reads : undefined, error, allow }
}

/** What an answer can name and how to open it, and how to ask about one part of a
 *  draft. */
const Things = createContext<{
  known: Known
  open: (thing: NonNullable<Piece['open']>) => void
  change: (part: string, step?: string) => void
}>({ known: { steps: [], files: [], runs: [] }, open: () => {}, change: () => {} })

/** AI authoring beside the work (REQ-AUTHOR-01..17, ADR 0024): the person asks
 *  for a workflow or a change, watches it being made, reads and corrects what
 *  would change. Only Save writes anything, and only Test runs a step. The
 *  conversations live in assistantStore, so nothing done elsewhere loses one. */
export function AssistantPanel({
  open,
  focusRequest = 0,
  workflow,
  localServers,
  onSaved,
  onOpen,
  onClose,
  onOpenSettings,
  onOpenStep,
  onOpenRun,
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
  /** Shows a step of the open workflow, or a run. */
  onOpenStep: (step: string) => void
  onOpenRun: (run: string) => void
  /** Saves pending canvas edits, so a revision starts from what is on screen. */
  beforeRevise?: () => Promise<unknown>
}) {
  const formId = useId()
  const serverUrl = useLive((s) => s.serverUrl)
  const [chosen, setChosen] = useState(savedModel)
  const choices = useModelGroups(serverUrl, localServers, open)
  const { reads, error: readsError, allow } = useAssistantReads(serverUrl, open)
  const looks = reads?.includes(chosen.provider) ?? false
  const [viewing, setViewing] = useState(false)
  const [sinceSaved, setSinceSaved] = useState(false)
  const [over, setOver] = useState<'history' | 'notes'>()
  const browsing = over !== undefined
  const [suggested, setSuggested] = useState<Turn>()
  const [file, setFile] = useState<string>()
  const input = useRef<HTMLTextAreaElement>(null)
  const modelField = useRef<HTMLSelectElement>(null)
  const { nodes, run, edits } = useOnScreen()
  useFollowSelection(serverUrl)

  const saved = workflow?.libraryId
  const besides = useAssistant((s) => s.besides)
  const libraryId = saved === besides ? undefined : saved
  const c = useAssistant((s) => conversationOf(s, serverUrl, libraryId))
  // Each conversation is read from its last request on.
  const place = `conversation ${c?.id}`
  const thread = useKeptScroll<HTMLDivElement>(place, true, true)
  const any = useAssistant((s) =>
    s.conversations.some((o) => o.server === serverUrl && o.turns.length > 0),
  )
  const unsaved = useAssistant((s) => s.unsaved)
  const turns = c?.turns ?? noTurns
  const last = turns.at(-1)
  const working = workingTurn(c)
  const pending = pendingTurn(c)
  const lastSaved = turns.findLast((t) => t.outcome === 'saved')
  // A request goes on from the draft, so the steps are the ones in it.
  const targets = pending?.result?.draft?.workflow.nodes ?? (libraryId ? nodes : [])
  const step = targets.find((n) => n.id === c?.step)
  const current = useWorkspace(
    (s) => s.documents.find((d) => d.libraryId && d.libraryId === libraryId)?.libraryHash,
  )
  const [versions, setVersions] = useState(false)
  const [undoError, setUndoError] = useState<string>()
  const text = c?.text ?? ''
  // A step nobody has written yet, on screen or in the draft.
  const unwritten = useWorker(step?.worker) === null && !pending
  // A step without instructions is not complete: only a request about it can use it.
  const newEdits = libraryId
    ? edits.filter(
        (e) =>
          !pending?.carries?.includes(e.worker) &&
          (e.worker.objective.trim() || e.step === step?.id),
      )
    : []

  // A request that was looked for, once its conversation is on screen.
  const wanted = useRef<string>(undefined)
  useEffect(() => {
    const at = wanted.current && document.getElementById(`turn-${wanted.current}`)
    if (!at) return
    wanted.current = undefined
    at.scrollIntoView({ block: 'start' })
    at.focus({ preventScroll: true })
  })

  /** Opens a conversation, with its workflow, at one of its requests. */
  async function goTo(other: Conversation, turn?: string) {
    if (other.libraryId && other.libraryId !== saved) await onSaved(other.libraryId)
    useAssistant.setState({ besides: other.libraryId ? undefined : saved })
    show(other)
    wanted.current = turn
    setOver(undefined)
  }

  /** Moves from request to request, from where the person is reading. */
  function move(to: 'before' | 'after' | 'end' | Turn) {
    const box = thread.ref.current
    if (!box) return
    const top = (t: Turn) => document.getElementById(`turn-${t.id}`)!.offsetTop - 8
    const next =
      to === 'before'
        ? turns.findLast((t) => top(t) < box.scrollTop - 8)
        : to === 'after'
          ? turns.find((t) => top(t) > box.scrollTop + 8)
          : to === 'end'
            ? undefined
            : to
    box.scrollTo({ top: next ? top(next) : to === 'before' ? 0 : box.scrollHeight })
    if (next && typeof to !== 'string')
      document.getElementById(`turn-${next.id}`)?.focus({ preventScroll: true })
  }

  /** Alt with up or down, where it does not move in a text. */
  function onKeyDown(e: KeyboardEvent) {
    const way = e.key === 'ArrowUp' ? 'before' : e.key === 'ArrowDown' ? 'after' : undefined
    const field = e.target instanceof HTMLTextAreaElement && e.target.value
    if (!e.altKey || !way || field || browsing || turns.length < 2) return
    e.preventDefault()
    e.stopPropagation()
    move(way)
  }

  const steps = nodes.map((n) => n.id).join('\n')
  const opened = turns
    .flatMap((t) => t.attempts)
    .flatMap((a) => a.opened ?? [])
    .flatMap(({ of, refused }) =>
      !refused && of?.name && (of.open === 'file' || of.open === 'run')
        ? `${of.open} ${of.name}`
        : [],
    )
    .join('\n')
  const things = useMemo(() => {
    const names = opened.split('\n')
    const of = (kind: string) =>
      names.filter((n) => n.startsWith(kind)).map((n) => n.slice(kind.length))
    return {
      known: {
        steps: libraryId ? steps.split('\n').filter(Boolean) : [],
        files: of('file '),
        runs: of('run '),
      },
      open: ({ kind, name }: NonNullable<Piece['open']>) =>
        kind === 'step' ? onOpenStep(name) : kind === 'run' ? onOpenRun(name) : setFile(name),
      change: (part: string, step?: string) => {
        const about = `${part}: `
        edit(serverUrl, libraryId, ({ text }) => ({
          step,
          // A step is said by what the request changes; another part only by words.
          text: step || text.startsWith(about) ? text : about + text,
        }))
        input.current?.focus()
      },
    }
  }, [opened, steps, serverUrl, libraryId, onOpenStep, onOpenRun])

  // Esc stops a draft being written; otherwise it puts the assistant away.
  useEscape(open, () => {
    if (working) stop(working)
    else onClose()
  })

  const kept = useNotes((s) => (s.server === serverUrl ? s.notes : none))
  const notes = notesContext(kept)
  const said = useMemo(() => saidBefore(turns).length, [turns])
  const before = looks ? openedBefore(turns) : []
  const [noteError, setNoteError] = useState<string>()

  function openNotes(turn?: Turn) {
    setSuggested(turn)
    setOver(over === 'notes' && !turn ? undefined : 'notes')
  }

  /** The note a request suggests, unless it is kept already, was answered, or is
   *  suggested again below. */
  function suggestion(turn: Turn) {
    const rule = turn.result?.remember
    if (!rule || turn.noted) return undefined
    const later = turns.slice(turns.indexOf(turn) + 1)
    const known = [
      ...kept.map((n) => n.value.text),
      ...turns.filter((t) => t.noted || later.includes(t)).map((t) => t.result?.remember ?? ''),
    ]
    return known.some((other) => saysNoMore(rule, other)) ? undefined : rule
  }

  /** Keeps a note as the assistant wrote it. */
  async function keepSuggested(turn: Turn) {
    setNoteError(undefined)
    try {
      await keepNote(serverUrl, turn.result!.remember!)
      editTurn(c!.id, turn.id, () => ({ noted: 'kept' }))
    } catch (e) {
      setNoteError(message(e))
    }
  }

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

  function send(request: string, more: Partial<Ask> = {}, about?: StepTest) {
    const words = request.trim()
    if (!words) return
    if (!chosen.model) {
      modelField.current?.focus()
      return
    }
    const only = 'step' in more ? more.step : step?.id
    const left = c?.without ?? []
    const a: Ask = {
      text: words,
      target: only
        ? workflowLabel(only)
        : libraryId
          ? 'The whole workflow'
          : 'New workflow',
      step: only,
      model: chosen,
      context: [
        ...(notes && !left.includes('notes') ? [notes] : []),
        ...(libraryId && run && !left.includes('run')
          ? [{ name: run.label, content: run.note(only) }]
          : []),
        ...(about
          ? [{ name: `Test of ${workflowLabel(about.step)}`, content: testNote(about) }]
          : []),
      ],
      without: left,
      edits: left.includes('edits') ? [] : newEdits,
      look: looks,
      before: libraryId ? beforeRevise : undefined,
      ...more,
    }
    if (working && c) return enqueue(c, a)
    forgetPlace(place)
    void ask(serverUrl, libraryId, a)
  }

  /** Gives the model the result of a test, to correct the step or to say that it
   *  is fine. */
  function tell(test: StepTest) {
    told(test)
    send(
      `I tested ${workflowLabel(test.step)}. Read the result. If the step does not do what I asked for, correct it. If it does, say so and change nothing.`,
      { step: test.step },
      test,
    )
  }

  // The person started the test knowing that its result goes to the model. If
  // they asked for something else meanwhile, it stays a button.
  const tested = looks && !working ? last?.tests?.find(waitsToTell) : undefined
  const tellNow = useEffectEvent(tell)
  useEffect(() => {
    if (tested) tellNow(tested)
  }, [tested])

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

  /** Goes back to the version before the last draft that was saved. */
  async function takeSavedBack(turn: Turn) {
    setUndoError(undefined)
    try {
      await beforeRevise?.()
      await undo(c!, turn)
      await onSaved(libraryId!)
    } catch (e) {
      setUndoError(message(e))
    }
  }

  /** The saved version changed under this draft: asks for the same things from
   *  how it is now. */
  function askAgain() {
    if (!c || !pending) return
    const asked = askedFor(turns, pending)
    discard(c)
    send(asked, { step: pending.step })
  }

  /** What goes with the next request, how much of it there is, and what it is. */
  const extras = (
    [
      libraryId && run && ['run', run.label, run.note(step?.id).length],
      libraryId &&
        newEdits.length > 0 && [
          'edits',
          `Unsaved edits: ${newEdits.map((e) => workflowLabel(e.step)).join(', ')}`,
          JSON.stringify(newEdits).length,
        ],
      notes && ['notes', 'Notes', notes.content.length, notes.content],
      said > 0 && [
        'conversation',
        'This conversation',
        said,
        'What you asked before, and what came of it.',
      ],
      before.length > 0 && [
        'opened',
        `Opened before: ${before.length}`,
        before.reduce((sum, o) => sum + (o.bytes ?? 0), 0),
        before.map((o) => o.name).join('\n'),
      ],
    ] satisfies (false | '' | undefined | [Extra, string, number, string?])[]
  ).filter((extra) => !!extra)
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
    if (turn.result?.ask)
      return (
        <div className="assistant-choices" role="group" aria-label={turn.result.ask.question}>
          {turn.result.ask.options.map((option) => (
            <button
              key={option}
              type="button"
              className="btn"
              onClick={() => send(option, { step: turn.step })}
            >
              {option}
            </button>
          ))}
          <small>Choose one, or write your own answer below.</small>
        </div>
      )
    if (turn.result?.unchanged && turn.step)
      return (
        <button
          type="button"
          className="btn"
          onClick={() => {
            // The next requests are about all of it too.
            write({ step: undefined })
            send(turn.text, { step: undefined })
          }}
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
      onKeyDown={onKeyDown}
    >
      {file && (
        <ProjectFile name={file} libraryId={libraryId} onClose={() => setFile(undefined)} />
      )}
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
      {versions && libraryId && (
        <VersionHistory
          libraryId={libraryId}
          name={workflow?.name ?? ''}
          onlyAI
          onClose={() => setVersions(false)}
        />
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
            setOver(undefined)
            input.current?.focus()
          }}
        >
          <Icon name="plus" />
          New
        </button>
        {any && (
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label="Conversations"
            title="Conversations of this project"
            aria-pressed={over === 'history'}
            onClick={() => setOver(over === 'history' ? undefined : 'history')}
          >
            <Icon name="history" />
          </button>
        )}
        <button
          type="button"
          className="toolbar-icon-button"
          aria-label="Notes of the project"
          title="Notes of the project: what holds in every conversation"
          aria-pressed={over === 'notes'}
          onClick={() => openNotes()}
        >
          <Icon name="note" />
        </button>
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
      {unsaved && (
        <p role="alert" className="assistant-unsaved">
          Conversations are not being kept in the project: {unsaved}
        </p>
      )}
      {over === 'notes' && open && (
        <AssistantNotes
          key={suggested?.id}
          suggested={suggested?.result?.remember}
          onKept={() => {
            if (suggested && c) editTurn(c.id, suggested.id, () => ({ noted: 'kept' }))
            setOver(undefined)
          }}
          onClose={() => setOver(undefined)}
        />
      )}
      {over === 'history' && open && (
        <AssistantHistory
          libraryId={libraryId}
          current={c?.id}
          onOpen={goTo}
          onClose={() => setOver(undefined)}
        />
      )}
      {!browsing && turns.length > 1 && (
        <nav className="assistant-moves" aria-label="Requests in this conversation">
          <Menu
            label="Go to a request"
            icon="list"
            items={turns.map((t) => ({
              label: t.text,
              detail: [
                when(new Date(t.startedAt).toISOString()),
                t === pending ? 'draft not saved' : t.outcome === 'saved' && 'saved',
              ]
                .filter(Boolean)
                .join(' · '),
              onSelect: () => move(t),
            }))}
          />
          <span>{turns.length} requests</span>
          {pending && pending !== last && (
            <button type="button" className="btn" onClick={() => move(pending)}>
              Draft
            </button>
          )}
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label="Request before"
            title="Request before (Alt/Option + Up)"
            onClick={() => move('before')}
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label="Request after"
            title="Request after (Alt/Option + Down)"
            onClick={() => move('after')}
          >
            <Icon name="down" />
          </button>
          <button type="button" className="btn" onClick={() => move('end')}>
            Latest
          </button>
        </nav>
      )}

      <Things value={things}>
      <div
        inert={browsing}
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
          <article
            key={turn.id}
            id={`turn-${turn.id}`}
            tabIndex={-1}
            className="assistant-turn"
          >
            <p className="assistant-request">
              <span title={turn.target}>{turn.target}</span>
              {turn.text}
            </p>
            <AssistantTrace turn={turn} />
            {turn.partial?.reply && (
              <p>
                <Said text={turn.partial.reply} />
              </p>
            )}
            {turn.result && (
              <Reply turn={turn} result={turn.result} waits={turn === pending} />
            )}
            {turn.error && (
              <p role="alert" className="dialog-message dialog-error">
                {turn.error}
              </p>
            )}
            {next(turn)}
            {turn === lastSaved && !turn.undone && libraryId && (
              <div className="assistant-next">
                {turn.version?.before && turn.version.hash === current && !working && (
                  <button
                    type="button"
                    className="btn"
                    title="Goes back to the version before it. This one stays in the versions."
                    onClick={() => void takeSavedBack(turn)}
                  >
                    <Icon name="undo" />
                    Undo this change
                  </button>
                )}
                <button type="button" className="btn" onClick={() => setVersions(true)}>
                  <Icon name="history" />
                  Versions
                </button>
                {undoError && <p role="alert">Not undone: {undoError}</p>}
              </div>
            )}
            {c && turn.outcome === 'saved' && !turn.undone && (
              <AssistantTests
                conversation={c}
                turn={turn}
                offers={!pending && turn === lastSaved}
                tells={looks}
                busy={working !== undefined}
                onOpenRun={onOpenRun}
                onTell={tell}
                onWrong={(step) => {
                  write({
                    step,
                    text: text || `The test of ${workflowLabel(step)} returned something wrong: `,
                  })
                  input.current?.focus()
                }}
              />
            )}
            {suggestion(turn) && (
              <section className="assistant-suggested" aria-label="A note to keep">
                <p>
                  <small>Keep this for every conversation?</small>
                  {suggestion(turn)}
                </p>
                <div className="assistant-next">
                  <button type="button" className="btn" onClick={() => void keepSuggested(turn)}>
                    Keep note
                  </button>
                  <button type="button" className="btn" onClick={() => openNotes(turn)}>
                    Edit first
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => editTurn(c!.id, turn.id, () => ({ noted: 'no' }))}
                  >
                    No
                  </button>
                </div>
                {noteError && <p role="alert">Not kept: {noteError}</p>}
              </section>
            )}
          </article>
        ))}
      </div>
      </Things>

      <form
        inert={browsing}
        className="assistant-composer"
        onSubmit={(e) => {
          e.preventDefault()
          if (!text.trim()) return
          if (chosen.model) write({ text: '' })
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
        {c && c.queue && c.queue.length > 0 && (
          <section className="assistant-queue" aria-label="Waiting to be sent">
            <p>
              <small>{working ? 'Goes next, when this one ends' : 'Not sent yet'}</small>
              <button
                type="button"
                className="text-button"
                title={
                  working ? 'Stops what it is doing and sends the first of these' : undefined
                }
                onClick={() => sendNow(c)}
              >
                {working ? 'Stop and send now' : 'Send now'}
              </button>
            </p>
            <ul>
              {c.queue.map((a) => (
                <li key={a.id}>
                  <span title={a.text}>{a.text}</span>
                  <button
                    type="button"
                    className="toolbar-icon-button"
                    aria-label={`Edit: ${a.text}`}
                    title="Put it back in the message"
                    onClick={() => {
                      unqueue(c, a.id)
                      write({ text: [a.text, text].filter(Boolean).join('\n\n'), step: a.step })
                      input.current?.focus()
                    }}
                  >
                    <Icon name="edit" />
                  </button>
                  <button
                    type="button"
                    className="toolbar-icon-button"
                    aria-label={`Do not send: ${a.text}`}
                    title="Do not send"
                    onClick={() => unqueue(c, a.id)}
                  >
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="assistant-box">
          <div className="assistant-target">
            <label>
              {!libraryId ? 'Creates' : unwritten ? 'Writes' : 'Changes'}
              <select
                aria-label="What this request changes"
                aria-describedby={`${formId}-rest`}
                value={step ? `step ${step.id}` : libraryId ? 'all' : 'new'}
                onChange={({ target: { value } }) => {
                  const own = value.startsWith('step ') ? value.slice(5) : undefined
                  useAssistant.setState({
                    besides: value === 'new' || (own && !libraryId) ? saved : undefined,
                  })
                  if (value === 'new' && libraryId) return
                  edit(serverUrl, own ? libraryId : value === 'new' ? undefined : saved, () => ({
                    step: own,
                  }))
                }}
              >
                {saved && <option value="all">{`all of ${workflow?.name}`}</option>}
                {targets.length > 0 && (
                  <optgroup label={libraryId ? 'Only one step' : 'Only one step of the draft'}>
                    {targets.map(({ id }) => (
                      <option key={id} value={`step ${id}`}>
                        {workflowLabel(id)}
                      </option>
                    ))}
                  </optgroup>
                )}
                <option value="new">a new workflow</option>
              </select>
            </label>
            {/* On screen only when it says why something cannot be done. */}
            <small
              id={`${formId}-rest`}
              className={!libraryId && workflow && !saved ? undefined : 'sr-only'}
            >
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
          <label className="sr-only" htmlFor={`${formId}-text`}>
            Describe the process or the change
          </label>
          <textarea
            ref={input}
            id={`${formId}-text`}
            rows={2}
            value={text}
            placeholder={
              working
                ? 'Write the next request'
                : pending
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
            <AssistantSends
              extras={extras}
              without={c?.without ?? []}
              onLeave={(without) => write({ without })}
              look={
                reads && {
                  on: looks,
                  model: chosen.model,
                  local: chosen.provider.startsWith('local-'),
                  error: readsError,
                  allow: (yes) => void allow(chosen.provider, yes),
                }
              }
            />
            <select
              aria-label="Model that writes the draft"
              title="The model that writes the draft. Each AI step keeps its own."
              ref={modelField}
              data-needed={!chosen.model}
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
              {!choices.some((g) => g.id === chosen.provider && g.models.includes(chosen.model)) && (
                <option value={JSON.stringify([chosen.provider, chosen.model])}>
                  {chosen.model || 'Choose a model'}
                </option>
              )}
              {choices.filter((g) => g.models.length > 0).map((group) => (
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
            {working && (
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
            )}
            {(!working || text.trim()) && (
              <button
                key="send"
                type="submit"
                className="assistant-submit"
                aria-label={working ? 'Send next' : 'Send'}
                title={working ? 'Sends it when this one ends (Enter)' : 'Send (Enter)'}
                disabled={!text.trim()}
              >
                <LineIcon d="M8 13V3.5M3.8 7.5 8 3.3l4.2 4.2" />
              </button>
            )}
          </div>
        </div>
        <p className="assistant-note">
          {pending && !pending.result?.problems?.length
            ? 'WEE checked that the steps fit together, not that the answers will be right.'
            : 'AI can be wrong. Nothing is saved until you review it.'}
        </p>
      </form>
    </aside>
    </>
  )
}

/** What the model says. The steps, files and runs it names open. */
function Said({ text }: { text: string }) {
  const { known, open } = use(Things)
  return mentions(text, known).map((piece, i) =>
    piece.open ? (
      <button
        key={i}
        type="button"
        className="assistant-mention"
        title={`Open the ${piece.open.kind}`}
        onClick={() => open(piece.open!)}
      >
        {piece.text}
      </button>
    ) : (
      piece.text
    ),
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
function grouped({ result, follows, step: only }: Turn): Group[] {
  if (!result) return []
  const { nodes = [] } = result.draft?.workflow ?? {}
  const groups = new Map<string, AuthorChange[]>()
  for (const c of result.changes ?? []) {
    let title = c.target[0].toUpperCase() + c.target.slice(1)
    if (c.target === 'edges') title = 'Order of the steps'
    if (c.target.startsWith('node ')) title = workflowLabel(c.target.slice(5))
    if (c.target.startsWith('worker ')) {
      const ref = c.target.slice(7)
      const step = nodes.find((n) => n.worker === ref)
      // A draft already decided on is not kept, only what it changed.
      title = workflowLabel(step?.id ?? only ?? ref.split('@')[0])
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
  saved: 'You saved this as a new version',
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
  const { change } = use(Things)
  const groups = grouped(turn)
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
              onChange={waits ? () => change(title, node.id) : undefined}
            />
          )
        const order = changes[0].target === 'edges' ? moved(result) : []
        const reworded = changes.filter((c) => c.before || c.after)
        return (
          <section key={title} data-part={node?.id}>
            <h4>{title}</h4>
            {reworded.length > 0 && (
              <DiffFiles
                plain
                files={reworded.map(({ detail = '', before = [], after = [] }) => ({
                  name: texts[detail] ?? detail,
                  type: 'modify',
                  hunks: textHunks(before.join('\n'), after.join('\n')),
                }))}
              />
            )}
            {order.length > 0
              ? order.map((line) => <p key={line}>{line}</p>)
              : changes
                  .filter((c) => !c.before && !c.after)
                  .map((c, i) => <p key={i}>{plain(c)}</p>)}
            {waits && (
              <button
                type="button"
                className="text-button"
                aria-label={`Change this: ${title}`}
                onClick={() => change(title, node?.id)}
              >
                Change this
              </button>
            )}
          </section>
        )
      })}
    </div>
  )
  const said =
    [result.reply, result.ask?.question].filter(Boolean).join('\n\n') ||
    (groups.length > 0
      ? `Here is a draft. It changes ${parts} of the workflow.`
      : // What could not become a draft says why, below.
        problems.length === 0 && 'This draft changes nothing.')
  return (
    <div className="assistant-review">
      {said && (
        <p>
          <Said text={said} />
        </p>
      )}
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
      {result.unchanged && !result.ask && problems.length === 0 && (
        // Said by WEE: a model can write that it changed something and return nothing.
        <small>No draft was made. The workflow is the same.</small>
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
              {turn.undone
                ? 'You saved this, and went back to the version before it'
                : turn.outcome && outcomes[turn.outcome]}
              <small>
                {turn.savedAt && `${when(new Date(turn.savedAt).toISOString())} · `}
                {parts} changed
              </small>
            </summary>
            {list}
          </details>
        )
      )}
    </div>
  )
})
