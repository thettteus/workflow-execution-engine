import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadNotes, saysNoMore, useNotes } from '../assistantNotes'
import { useAssistant } from '../assistantStore'
import type { Node, Worker } from '../core/model'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { dirOf, rememberWorker, unsavedKeyOf, useUnsavedSteps } from '../workerModels'
import { AssistantPanel } from './AssistantPanel'

const worker = (objective: string) =>
  ({
    id: 'classifier',
    version: '0.1.0',
    objective,
    constraints: [],
    tools: [],
    contextPolicy: { mode: 'full' },
    contract: { goal: 'g', outputSchema: {}, successCriteria: [], rules: [], maxRetries: 1 },
    model: { provider: 'openai', model: 'm' },
  }) as unknown as Worker
const workflow = { id: 'triage', version: '0.1.0', nodes: [{ id: 'classify', worker: 'classifier@0.1.0' }, { id: 'save', tool: { toolName: 'filesystem', input: {} } }], edges: [], budget: {} } as never
const draft: liveClient.AuthorDraft = {
  reply: 'The criteria are stricter now.',
  draft: { workflow, workers: [worker('Kept line.\nNew line.')] },
  base: { workflow, workers: [worker('Kept line.\nOld line.')] },
  changes: [
    { op: 'added', target: 'node save', concern: 'approval', detail: 'asks for approval before it runs: write label.txt' },
    { op: 'changed', target: 'worker classifier@0.1.0', detail: 'instructions', before: ['Old line.'], after: ['New line.'] },
    { op: 'changed', target: 'worker classifier@0.1.0', detail: 'constraints', before: [], after: ['Cite a line.'] },
    { op: 'changed', target: 'worker classifier@0.1.0', detail: 'rules', before: [], after: ['One label.'] },
  ],
  provenance: { provider: 'openai', model: 'gpt-4.1', attempts: 1, inputTokens: 100, outputTokens: 50, costUsd: 0.01, descriptionHash: 'd' },
  baseHash: 'h1',
}

const triage = { name: 'Triage', libraryId: 'triage' }
const steps: Node[] = [{ id: 'classify', worker: 'classifier@0.1.0' }, { id: 'save', tool: { toolName: 'filesystem', input: {} } }] as never

/** The open workflow, as the editor has it. */
function edit(libraryId = 'triage', nodes = steps) {
  act(() =>
    useWorkspace.setState({
      activeDocumentId: libraryId,
      documents: [{ id: libraryId, libraryId }] as never,
      nodes: nodes.map((node) => ({ id: node.id, position: { x: 0, y: 0 }, data: { node } })) as never,
      selectedNodeId: null,
    }),
  )
}
const select = (id: string | null) => act(() => useWorkspace.setState({ selectedNodeId: id }))

function open(props: Partial<Parameters<typeof AssistantPanel>[0]> = {}) {
  const all = {
    open: true,
    localServers: [],
    onOpen: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenStep: vi.fn<(step: string) => void>(),
    onOpenRun: vi.fn<(run: string) => void>(),
    onSaved: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    beforeRevise: vi.fn().mockResolvedValue(undefined),
    ...props,
  }
  const view = render(<AssistantPanel {...all} />)
  return { ...all, rerender: (next: typeof props) => view.rerender(<AssistantPanel {...all} {...next} />) }
}

const message = () => screen.getByRole('textbox', { name: 'Describe the process or the change' })
const target = () => screen.getByRole('combobox', { name: 'What this request changes' })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
/** Opens what goes with the message. */
const context = async () => fireEvent.click(await screen.findByRole('button', { name: /^Context/ }))
const drafts = () => vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)

function ask(text: string) {
  fireEvent.change(message(), { target: { value: text } })
  fireEvent.click(button('Send'))
}

beforeEach(() => {
  vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({} as never)
  vi.spyOn(liveClient, 'fetchStepTestPlan').mockRejectedValue(new Error('no run yet'))
  vi.spyOn(liveClient, 'fetchConnectionModels').mockResolvedValue(['gpt-4.1', 'gpt-4.1-mini'])
  // Nothing is saved yet for ai-step.
  vi.spyOn(liveClient, 'fetchWorkerVersions').mockImplementation(async (_, id) => (id === 'ai-step' ? [] : [worker('a')]))
  localStorage.setItem('wee.assistant-model', '{"provider":"openai","model":"gpt-4.1"}')
  edit()
})

afterEach(() => {
  vi.restoreAllMocks()
  useAssistant.setState({ conversations: [], current: {}, besides: undefined, landed: undefined })
  useNotes.setState({ server: undefined, notes: [] })
  useUnsavedSteps.setState({}, true)
  useLive.setState(useLive.getInitialState())
  useWorkspace.setState(useWorkspace.getInitialState())
  localStorage.clear()
})

describe('AssistantPanel', () => {
  it('shows what would change, lets the person correct it, and saves only when they choose', async () => {
    const call = drafts()
    const accept = vi.spyOn(liveClient, 'acceptDraft').mockResolvedValue({ id: 'triage' } as never)
    const { onSaved, beforeRevise } = open({ workflow: triage })
    ask('Tighten the criteria.')

    expect(await screen.findByText('The criteria are stricter now.')).toBeInTheDocument()
    expect(screen.getByText(/write label\.txt/)).toBeInTheDocument()
    expect(
      screen.getByText('Changed instructions, rules, rules for the answer'),
    ).toBeInTheDocument()
    expect(beforeRevise).toHaveBeenCalled()
    expect(call.mock.calls[0][1]).toMatchObject({ description: 'Tighten the criteria.', libraryId: 'triage', step: undefined })

    fireEvent.click(button('See changes'))
    const view = within(screen.getByRole('dialog', { name: 'Changes in this draft' }))
    expect(view.getByText('classifier.worker.yaml')).toBeInTheDocument()
    fireEvent.click(view.getByRole('button', { name: 'Edit' }))
    const lines = view.getByRole<HTMLTextAreaElement>('textbox')
    fireEvent.change(lines, { target: { value: lines.value.replace('New line.', 'My line.') } })
    fireEvent.click(view.getByRole('button', { name: 'Close' }))
    expect(screen.getByText('With your corrections, not saved yet')).toBeInTheDocument()
    expect(accept).not.toHaveBeenCalled()

    fireEvent.click(button('Save to Triage'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('triage'))
    expect(accept.mock.calls[0][1].draft?.workers[0].objective).toBe('Kept line.\nMy line.')
    expect(accept.mock.calls[0][1].provenance.edited).toBe(true)
    expect(screen.getByText(/You saved this as a new version/)).toBeInTheDocument()
  })

  it('asks for a model the first time, and never guesses one', async () => {
    localStorage.clear()
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({ OPENAI_API_KEY: true })
    const call = drafts()
    open({ workflow: triage })
    const model = screen.getByRole('combobox', { name: 'Model that writes the draft' })
    expect(model).toHaveDisplayValue('Choose a model')
    ask('Tighten the criteria.')
    expect(call).not.toHaveBeenCalled()
    expect(model).toHaveFocus()
    expect(message()).toHaveValue('Tighten the criteria.')

    await within(model).findByRole('option', { name: 'gpt-4.1-mini' })
    fireEvent.change(model, { target: { value: '["openai","gpt-4.1-mini"]' } })
    fireEvent.click(button('Send'))
    await screen.findByText('The criteria are stricter now.')
    expect(call.mock.calls[0][1]).toMatchObject({ provider: 'openai', model: 'gpt-4.1-mini' })
  })

  it('continues the unsaved draft, and Discard goes back to the saved version', async () => {
    const call = drafts()
    open({ workflow: triage })
    ask('First change.')
    await screen.findByRole('button', { name: 'Discard' })
    ask('Second change.')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1]).toMatchObject({ draft: draft.draft, baseHash: 'h1' })
    expect(await screen.findByText('Continued by the next draft')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Discard' })).toHaveLength(1)

    fireEvent.click(button('Discard'))
    expect(screen.queryByRole('button', { name: 'Save to Triage' })).not.toBeInTheDocument()
    ask('Third change.')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3))
    expect(call.mock.calls[2][1].draft).toBeUndefined()
    await screen.findByRole('button', { name: 'Discard' })
  })

  it('changes the step chosen on the canvas, and leaving the step loses nothing', async () => {
    const call = drafts()
    open({ workflow: triage })
    expect(target()).toHaveDisplayValue('all of Triage')
    select('classify')
    expect(target()).toHaveDisplayValue('Classify')
    expect(target()).toHaveAccessibleDescription('The rest stays as it is.')
    fireEvent.change(message(), { target: { value: 'Tighten it.' } })
    select(null)
    select('save')
    expect(target()).toHaveDisplayValue('Classify')
    fireEvent.click(button('Send'))
    expect(await screen.findByTitle('Classify')).toHaveTextContent('Classify')
    expect(call.mock.calls[0][1]).toMatchObject({ description: 'Tighten it.', step: 'classify' })

    fireEvent.click(button('Change the whole workflow instead'))
    expect(target()).toHaveDisplayValue('all of Triage')
    await screen.findByRole('button', { name: 'Discard' })
  })

  it('describes a new workflow beside the open one, each in its own conversation', async () => {
    const call = drafts()
    const { rerender } = open({ workflow: triage })
    fireEvent.change(message(), { target: { value: 'About triage' } })
    fireEvent.change(target(), { target: { value: 'new' } })
    expect(message()).toHaveValue('')
    expect(target()).toHaveAccessibleDescription('The open workflow stays as it is.')
    ask('Label issues.')
    await screen.findByRole('button', { name: 'Create workflow' })
    expect(call.mock.calls[0][1].libraryId).toBeUndefined()
    fireEvent.change(target(), { target: { value: 'all' } })
    expect(message()).toHaveValue('About triage')
    expect(screen.queryByText('Label issues.')).not.toBeInTheDocument()

    rerender({ workflow: { name: 'Sketch' } })
    expect(target()).toHaveAccessibleDescription('Continues the draft above.')
    fireEvent.click(button('Discard'))
    expect(target()).toHaveAccessibleDescription(/not saved yet/)
  })

  it('names the workflow it is about, and offers suggestions only before the first request', async () => {
    drafts().mockRejectedValueOnce(new Error('openai: status 401: Incorrect API key provided.'))
    const { onOpenSettings } = open({ workflow: triage })
    expect(screen.getByRole('heading', { name: 'AI assistant Triage' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Suggestions' })).toBeInTheDocument()
    ask('A change.')
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect API key provided.')
    expect(screen.queryByRole('list', { name: 'Suggestions' })).not.toBeInTheDocument()
    fireEvent.click(button('Model settings'))
    expect(onOpenSettings).toHaveBeenCalled()
  })

  it('describes an AI step the draft adds the way its settings do', async () => {
    const check = {
      ...worker('Check the label.'),
      id: 'checker',
      description: 'Says whether the label is right.',
      constraints: ['Judge only the issue.'],
      contract: {
        goal: 'g',
        rules: [],
        outputSchema: { type: 'object', properties: { right: { type: 'boolean' } } },
        successCriteria: ['A wrong label is never called right.'],
        maxRetries: 2,
      },
      model: { provider: 'openai', model: 'm', cascade: [{ provider: 'openai', model: 'n' }] },
    } as unknown as Worker
    vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue({
      ...draft,
      base: { workflow: { ...(workflow as object), edges: [{ from: 'classify', to: 'save' }] } as never, workers: [worker('a')] },
      draft: {
        workflow: {
          ...(workflow as object),
          nodes: [...steps, { id: 'check-label', worker: 'checker@0.1.0' }],
          edges: [{ from: 'classify', to: 'check-label' }, { from: 'check-label', to: 'save' }],
        } as never,
        workers: [worker('a'), check],
      },
      changes: [
        { op: 'added', target: 'node check-label', detail: 'AI step checker@0.1.0' },
        { op: 'added', target: 'worker checker@0.1.0', concern: 'model', detail: 'openai:m' },
        { op: 'changed', target: 'edges', detail: '2 edge(s)' },
      ],
    })
    open({ workflow: triage })
    ask('Check the label.')
    const added = (await screen.findByText('New AI step')).closest('details')!
    expect(added.open).toBe(true)
    for (const words of [
      'Check Label',
      'Says whether the label is right.',
      'after Classify, before Save',
      'm (openai), then n',
      'up to 2, when the answer does not fit',
      'Check the label.',
      'right Yes or no',
      'Judge only the issue.',
      'A wrong label is never called right.',
    ])
      expect(added).toHaveTextContent(words)
    expect(screen.getByText('Adds Check Label → Save')).toBeInTheDocument()
    expect(screen.getByText('Removes Classify → Save')).toBeInTheDocument()
  })

  it('shows a corrected step by what changed since the draft before, not as new (REQ-UI-67)', async () => {
    const next = { ...draft, draft: { ...draft.draft!, workers: [worker('Kept line.\nNewest line.')] } }
    const call = drafts().mockResolvedValueOnce(draft).mockResolvedValueOnce(next)
    open({ workflow: triage })
    ask('First change.')
    await screen.findByRole('button', { name: 'Discard' })
    const step = () => [...document.querySelectorAll<HTMLElement>('.draft-step')].at(-1)!
    expect(step()).toHaveTextContent('Changed instructions, rules, rules for the answer')
    expect(step()).toHaveTextContent('Old line.')

    ask('Shorter.')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    await screen.findByText('Continued by the next draft')
    expect(step()).toHaveTextContent('changed since the draft before')
    expect(step()).toHaveTextContent('New line.')
    expect(step()).toHaveTextContent('Newest line.')
    expect(step()).not.toHaveTextContent('Old line.')
    fireEvent.click(within(step()).getByRole('button', { name: 'Whole step' }))
    expect(within(step()).getByText('Instructions')).toBeInTheDocument()

    fireEvent.click(button('See changes'))
    const dialog = screen.getByRole('dialog')
    expect(dialog).not.toHaveTextContent('Old line.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Since the saved version' }))
    expect(dialog).toHaveTextContent('Old line.')
  })

  it('says that a step changed when only its settings in the workflow did', async () => {
    const narrow = [{ ...steps[0], contextPolicy: { mode: 'none' } }, steps[1]]
    const same: liveClient.AuthorDraft = { ...draft, changes: [{ op: 'changed', target: 'node classify', detail: 'context policy' }] }
    const next = { ...same, draft: { ...draft.draft!, workflow: { ...(workflow as object), nodes: narrow } as never } }
    const call = drafts().mockResolvedValueOnce(draft).mockResolvedValueOnce(same).mockResolvedValueOnce(next)
    open({ workflow: triage })
    const about = () => [...document.querySelectorAll('.draft-step > summary small')].at(-1)
    for (const [round, words] of [undefined, 'as in the draft before', 'changed since the draft before'].entries()) {
      ask(`Round ${round}.`)
      await waitFor(() => expect(call).toHaveBeenCalledTimes(round + 1))
      await screen.findByRole('button', { name: 'Discard' })
      if (words) await waitFor(() => expect(about()).toHaveTextContent(words))
    }
  })

  it('writes a step nobody has written yet, from what the person started', async () => {
    edit('triage', [...steps, { id: 'ai-step', worker: 'ai-step@1.0.0' }])
    const { serverUrl } = useLive.getState()
    const started = { ...worker('Sum up.'), id: 'ai-step', model: { provider: '', model: '' } } as Worker
    act(() =>
      useUnsavedSteps.setState({
        [unsavedKeyOf(serverUrl, useWorkspace.getState(), { id: 'ai-step', worker: 'ai-step@1.0.0' })]: { draft: started, schemaText: '' },
      }),
    )
    const call = drafts()
    open({ workflow: triage })
    // It has no model yet, so a request about anything else leaves it alone.
    expect(screen.queryByText('Unsaved edits: AI Step')).not.toBeInTheDocument()
    select('ai-step')
    expect(await screen.findByRole('heading', { name: 'What should AI Step do?' })).toBeInTheDocument()
    expect(message()).toHaveAttribute('placeholder', 'Say what this step should do')
    await context()
    expect(screen.getByText('Unsaved edits: AI Step')).toBeInTheDocument()
    fireEvent.click(button('Sum up'))
    fireEvent.click(button('Send'))
    await waitFor(() => expect(call).toHaveBeenCalled())
    expect(call.mock.calls[0][1]).toMatchObject({ step: 'ai-step', edits: [{ step: 'ai-step', worker: started }] })
    await screen.findByRole('button', { name: 'Discard' })
  })

  it('never sends a suggestion by itself', async () => {
    const call = drafts()
    open({ workflow: triage })
    select('classify')
    fireEvent.click(within(screen.getByRole('list', { name: 'Suggestions' })).getByRole('button', { name: 'Write success criteria' }))
    expect(message()).toHaveValue('Write success criteria a person can check by reading the output.')
    expect(call).not.toHaveBeenCalled()
  })

  it('sends the last run and unsaved edits, by name, unless the person leaves them out', async () => {
    const call = drafts()
    act(() => {
      useLive.setState((s) => ({
        live: { ...s.live, state: 'failed', executionId: 'run-1', nodes: { classify: { id: 'classify', status: 'failed', error: 'over budget' } } as never },
        audit: { workflow: { nodes: [{ id: 'classify' }] }, nodes: { classify: { state: 'failed', content: btoa('half an answer') } } } as never,
      }))
      const { serverUrl } = useLive.getState()
      useUnsavedSteps.setState({
        [unsavedKeyOf(serverUrl, useWorkspace.getState(), steps[0])]: { draft: worker('Mine.'), schemaText: null } as never,
      })
    })
    open({ workflow: triage })
    ask('Why did it fail?')
    await waitFor(() => expect(call).toHaveBeenCalled())
    const sent = call.mock.calls[0][1]
    expect(sent.context).toEqual([
      { name: 'Last run: failed at Classify', content: expect.stringMatching(/classify: failed\. over budget[^]*half an answer/) },
    ])
    expect(sent.edits).toEqual([{ step: 'classify', worker: expect.objectContaining({ objective: 'Mine.' }) }])

    fireEvent.click(await screen.findByRole('button', { name: 'New' }))
    await context()
    fireEvent.click(button('Last run: failed at Classify'))
    fireEvent.click(button('Unsaved edits: Classify'))
    ask('Make it shorter.')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1].context).toEqual([])
    expect(call.mock.calls[1][1].edits).toBeUndefined()
    await screen.findByRole('button', { name: 'Discard' })
  })

  it('shows what the model really does, and the tab says when a hidden draft is ready', async () => {
    let finish!: (d: liveClient.AuthorDraft) => void
    let say!: (p: liveClient.AuthorProgress) => void
    vi.spyOn(liveClient, 'draftWorkflow').mockImplementation((_s, _b, _a, onProgress) => {
      say = onProgress!
      return new Promise((resolve) => (finish = resolve))
    })
    const { rerender, onOpen } = open({ workflow: triage })
    ask('A change.')
    await waitFor(() => expect(say).toBeDefined())
    act(() => say({ kind: 'sent', attempt: 1, attempts: 3, messages: [{ role: 'user', content: 'The whole prompt' }] }))
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for gpt-4.1')
    // What it does is one line. The exact words are a press away.
    expect(screen.queryByText('Sent to gpt-4.1: workflow')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('status'))
    fireEvent.click(screen.getByText('Sent to gpt-4.1: workflow'))
    expect(screen.getByText(/The whole prompt/)).toBeInTheDocument()
    act(() => say({ kind: 'text', attempt: 1, attempts: 3, text: '{"reply":"Stricter.","workers":[{"id":"classifier","objective":"Pi' }))
    expect(await screen.findByText('Stricter.')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Writing Classifier: instructions')

    rerender({ open: false, workflow: triage })
    expect(button('AI is writing…')).toBeInTheDocument()
    act(() => {
      say({ kind: 'answered', attempt: 1, attempts: 3, inputTokens: 100, outputTokens: 50, costUsd: 0.01 })
      say({ kind: 'checked', attempt: 1, attempts: 3 })
      finish(draft)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Review AI draft' }))
    expect(onOpen).toHaveBeenCalled()
    rerender({ open: true, workflow: triage })
    expect(screen.getByRole('status')).toHaveTextContent('Worked for')
    expect(screen.getByRole('status').closest('summary')).toHaveTextContent('150 tokens, $0.0100')
  })

  it('starts over at any time, and the history brings a conversation back', async () => {
    drafts()
    open({ workflow: triage })
    ask('A change.')
    await screen.findByRole('button', { name: 'Discard' })
    fireEvent.click(button('New'))
    expect(screen.queryByText('A change.')).not.toBeInTheDocument()
    expect(message()).toHaveFocus()

    fireEvent.click(button('Conversations'))
    fireEvent.click(button(/^A change\..*Draft not saved$/))
    expect(await screen.findByRole('button', { name: 'Save to Triage' })).toBeEnabled()
    fireEvent.click(button('Conversations'))
    fireEvent.click(button('More about A change.'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(screen.queryByText('A change.')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Conversations' })).not.toBeInTheDocument()
  })

  const said = (id: string, text: string, more = {}) => ({ id, text, target: 'All', with: [], model: 'm', startedAt: 1, state: 'done', attempts: [], result: { reply: `About ${text}`, unchanged: true, provenance: draft.provenance }, ...more }) as never
  const talk = (id: string, libraryId: string, turns: never[], more = {}) => ({ id, server: useLive.getState().serverUrl, libraryId, text: '', without: [], at: 1, turns, ...more }) as never

  it('still shows what a saved draft changed after the page was opened again', () => {
    const changes = [{ op: 'changed', target: 'worker classifier@0.1.0', detail: 'success criteria', before: ['Cites a line.'], after: ['Cites a line.', 'Names one label.'] }]
    const saved = said('t1', 'More criteria.', { step: 'classify', outcome: 'saved', savedAt: Date.parse('2026-12-26T12:01:00'), result: { reply: 'More criteria.', changes, provenance: draft.provenance } })
    act(() => useAssistant.setState({ conversations: [talk('c1', 'triage', [saved])], current: { [JSON.stringify([useLive.getState().serverUrl, 'triage'])]: 'c1' } }))
    open({ workflow: triage })
    const past = screen.getByText(/You saved this as a new version/).closest('details')!
    expect(past).toHaveTextContent(/Dec 26, 2026.* · 1 part changed/)
    expect(within(past).getByRole('heading', { name: 'Classify' })).toBeInTheDocument()
    expect([...past.querySelectorAll('.diff-code-insert')].map((l) => l.textContent)).toEqual(['Names one label.'])
  })

  it('finds what was said about any workflow, names it, and opens it there (REQ-AUTHOR-12)', async () => {
    vi.spyOn(liveClient, 'fetchLibrary').mockResolvedValue([{ id: 'other', name: 'Release notes' }] as never)
    act(() => useAssistant.setState({ conversations: [talk('c1', 'triage', [said('t1', 'labels')]), talk('c2', 'other', [said('t2', 'the format'), said('t3', 'the date')])] }))
    const { onSaved } = open({ workflow: triage })
    fireEvent.click(button('Conversations'))
    // The workflow on screen comes first. The others are a press away.
    expect(button('This workflow')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /^the format/ })).not.toBeInTheDocument()
    fireEvent.click(button('All'))
    expect(button(/^the format.*Last: the date.*2 requests/)).toBeInTheDocument()

    fireEvent.click(button('More about labels'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of the conversation' }), { target: { value: 'Which labels' } })
    fireEvent.click(button('Save'))
    expect(button(/^Which labels/)).toBeInTheDocument()

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'date' } })
    expect(screen.getAllByText('date', { selector: 'mark' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /^Which labels/ })).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: /^the date.*Release notes/ }))
    await waitFor(() => expect(screen.queryByRole('searchbox')).not.toBeInTheDocument())
    expect(onSaved).toHaveBeenCalledWith('other')
    expect(Object.values(useAssistant.getState().current)).toEqual(['c2'])
  })

  it('goes between requests and opens what an answer names (REQ-AUTHOR-13)', async () => {
    Element.prototype.scrollTo ??= () => {}
    const scroll = vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(() => {})
    vi.spyOn(liveClient, 'fetchProjectFile').mockResolvedValue('one label per line')
    const looked = { attempts: [{ sentAt: 1, sent: 1, thought: 0, wrote: 0, opened: [{ name: 'file docs/format.md', of: { open: 'file', name: 'docs/format.md' } }, { name: 'run exec-1', of: { open: 'run', name: 'exec-1' } }] }] }
    const reply = 'In `classify`, exec-1 broke docs/format.md.'
    act(() => useAssistant.setState({ conversations: [talk('c1', 'triage', [said('t1', 'first'), said('t2', 'second', { ...looked, result: { reply, unchanged: true, provenance: draft.provenance } })])], current: { [JSON.stringify([useLive.getState().serverUrl, 'triage'])]: 'c1' } }))
    const { onOpenStep, onOpenRun } = open({ workflow: triage })

    fireEvent.click(button('classify'))
    expect(onOpenStep).toHaveBeenCalledWith('classify')
    fireEvent.click(button('exec-1'))
    expect(onOpenRun).toHaveBeenCalledWith('exec-1')
    fireEvent.click(button('docs/format.md'))
    expect(await screen.findByRole('dialog', { name: 'docs/format.md' })).toBeInTheDocument()
    fireEvent.click(button('Close'))

    fireEvent.click(button('Go to a request'))
    fireEvent.click(screen.getByRole('menuitem', { name: /^first/ }))
    expect(document.activeElement).toHaveTextContent('first')
    scroll.mockClear()
    fireEvent.keyDown(message(), { key: 'ArrowUp', altKey: true })
    expect(scroll).toHaveBeenCalledTimes(1)
    fireEvent.change(message(), { target: { value: 'half a' } })
    fireEvent.keyDown(message(), { key: 'ArrowUp', altKey: true })
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  it('keeps every conversation where it was while the person looks elsewhere', async () => {
    drafts()
    const { rerender } = open({ workflow: triage })
    ask('A change.')
    await screen.findByRole('button', { name: 'Save to Triage' })
    fireEvent.change(message(), { target: { value: 'half a' } })
    edit('other')
    rerender({ workflow: { name: 'Other', libraryId: 'other' } })
    expect(screen.queryByRole('button', { name: 'Save to Triage' })).not.toBeInTheDocument()
    expect(message()).toHaveValue('')
    edit()
    rerender({ workflow: triage })
    expect(button('Save to Triage')).toBeInTheDocument()
    expect(message()).toHaveValue('half a')
  })

  it('stops, tries again, and gives a request back without losing what is typed', async () => {
    const call = vi.spyOn(liveClient, 'draftWorkflow').mockImplementation(
      (_url, _request, signal) =>
        new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    )
    open({ workflow: triage })
    ask('Classify an issue.')
    fireEvent.change(message(), { target: { value: 'And then' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(await screen.findByText('Stopped after')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    call.mockRejectedValueOnce(new Error('no key'))
    fireEvent.click(button('Try again'))
    expect(await screen.findByRole('alert')).toHaveTextContent('no key')
    expect(screen.getAllByText('Classify an issue.')).toHaveLength(1)
    fireEvent.click(button('Edit'))
    expect(message()).toHaveValue('Classify an issue.\n\nAnd then')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('asks again from the saved version when the same part changed since', async () => {
    const call = drafts()
    vi.spyOn(liveClient, 'acceptDraft').mockRejectedValue(Object.assign(new Error('Changed since this draft was made: Classify.'), { status: 409 }))
    const { onSaved } = open({ workflow: triage })
    ask('First.')
    await screen.findByRole('button', { name: 'Discard' })
    ask('Second.')
    await screen.findByText('Continued by the next draft')
    fireEvent.click(button('Save to Triage'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Changed since')
    expect(onSaved).not.toHaveBeenCalled()
    fireEvent.click(button('Ask again from the saved version'))
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3))
    expect(call.mock.calls[2][1]).toMatchObject({ description: 'First.\n\nSecond.', draft: undefined })
    await waitFor(() => expect(button('Discard')).toBeEnabled())
  })

  it('blocks Save while the draft has problems, and can ask AI to fix them', async () => {
    const call = drafts().mockResolvedValue({ ...draft, problems: ['node read: unknown tool "tool"'] })
    open()
    ask('Classify an issue.')
    expect(await screen.findByText('node read: unknown tool "tool"')).toBeInTheDocument()
    expect(button('Create workflow')).toBeDisabled()
    fireEvent.click(button('Ask AI to fix them'))
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1].description).toBe('Fix these problems:\nnode read: unknown tool "tool"')
    await waitFor(() => expect(button('Discard')).toBeInTheDocument())
  })

  it('does not say that an answer which is no draft changes nothing', async () => {
    drafts().mockResolvedValue({ provenance: draft.provenance, problems: ['budget: missing maxTokens'] })
    open()
    ask('Classify an issue.')
    expect(await screen.findByText('budget: missing maxTokens')).toBeInTheDocument()
    expect(screen.queryByText('This draft changes nothing.')).not.toBeInTheDocument()
  })

  it('offers the whole workflow when one step was not enough', async () => {
    const call = drafts().mockResolvedValue({ ...draft, reply: 'That needs another step.', unchanged: true, changes: undefined })
    open({ workflow: triage })
    select('classify')
    ask('Add a check after it.')
    expect(await screen.findByText('That needs another step.')).toBeInTheDocument()
    expect(screen.getByText('No draft was made. The workflow is the same.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Draft' })).not.toBeInTheDocument()
    fireEvent.click(button('Ask for the whole workflow'))
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1]).toMatchObject({ description: 'Add a check after it.', step: undefined })
    await waitFor(() => expect(button('Send')).toBeInTheDocument())
    expect(target()).toHaveValue('all')
  })

  it('looks at the project only for the provider the person allowed (REQ-AUTHOR-10)', async () => {
    let saved: Record<string, unknown> = { cacheMode: 'on' }
    vi.spyOn(liveClient, 'fetchSettings').mockImplementation(async () => saved as never)
    const save = vi.spyOn(liveClient, 'saveSettings').mockImplementation(async (_, s) => (saved = s as never) as never)
    const call = drafts()
    open({ workflow: triage, localServers: [{ id: 'local-ollama', label: 'Ollama', baseUrl: '', models: ['qwen3'] }] as never })
    await context()
    const look = await screen.findByRole('switch', { name: 'Can look at the project' })
    expect(look).not.toBeChecked()
    expect(look).toHaveAccessibleDescription(/sends what it opens to gpt-4\.1/)
    ask('Why did it fail?')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1))
    expect(call.mock.calls[0][1].look).toBeUndefined()

    fireEvent.click(look)
    await waitFor(() => expect(look).toBeChecked())
    // The other settings stay as they were.
    expect(save.mock.calls[0][1]).toEqual({ cacheMode: 'on', assistantReads: ['openai'] })
    await screen.findByText('The criteria are stricter now.')
    ask('And now?')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1]).toMatchObject({ look: true, maxTokens: 120000 })

    // Allowed for one provider is not allowed for the next one.
    const models = screen.getByRole('combobox', { name: 'Model that writes the draft' })
    fireEvent.change(models, { target: { value: JSON.stringify(['local-ollama', 'qwen3']) } })
    expect(look).not.toBeChecked()
    expect(look).toHaveAccessibleDescription(/stay on this computer/)
  })

  it('says what goes with a request, and leaves out what the person does not want (REQ-AUTHOR-14)', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({ assistantReads: ['openai'] } as never)
    const server = useLive.getState().serverUrl
    const looked = { attempts: [{ sentAt: 1, sent: 1, thought: 0, wrote: 0, opened: [{ name: 'file a.md', of: { open: 'file', name: 'a.md' }, bytes: 4000 }, { name: 'file .env', of: { open: 'file', name: '.env' }, refused: 'no' }] }] }
    act(() => {
      useNotes.setState({ server, notes: [{ id: 'n', rev: 'r', value: { text: 'Labels in Portuguese.', at: 1 } }] })
      useAssistant.setState({ conversations: [talk('c1', 'triage', [said('t1', 'first', looked)])], current: { [JSON.stringify([server, 'triage'])]: 'c1' } })
    })
    const call = drafts()
    open({ workflow: triage })
    expect(await screen.findByRole('button', { name: 'Context + project' })).toBeInTheDocument()
    await context()
    expect(await screen.findByRole('button', { name: 'Opened before: 1' })).toHaveAttribute('title', expect.stringContaining('about 1,000 tokens'))
    ask('And now?')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1))
    const sent = call.mock.calls[0][1]
    expect(sent.known).toEqual([{ open: 'file', name: 'a.md' }])
    expect(sent.context?.map((n) => n.name)).toEqual(['The conversation so far', 'Notes of the project'])
    expect(sent.context?.[1].content).toBe('- Labels in Portuguese.')

    await screen.findByText('The criteria are stricter now.')
    for (const name of ['Notes', 'This conversation', 'Opened before: 1']) fireEvent.click(button(name))
    ask('Alone.')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1]).toMatchObject({ context: [], known: undefined })
    await waitFor(() => expect(button('Send')).toBeInTheDocument())
  })

  it('asks with answers to choose from, and only the last question waits (REQ-AUTHOR-16)', async () => {
    const call = drafts().mockResolvedValueOnce({ unchanged: true, ask: { question: 'Which labels?', options: ['The ones on GitHub', 'New ones'] }, provenance: draft.provenance })
    open({ workflow: triage })
    ask('Use our labels.')
    expect(await screen.findByText('Which labels?')).toBeInTheDocument()
    fireEvent.click(button('New ones'))
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1].description).toBe('New ones')
    expect(call.mock.calls[1][1].context?.[0].content).toContain('Assistant asked: Which labels? (The ones on GitHub / New ones)')
    await screen.findByText('The criteria are stricter now.')
    expect(screen.queryByRole('button', { name: 'New ones' })).not.toBeInTheDocument()
  })

  it('keeps a note only when the person does, also after changing it (REQ-AUTHOR-15)', async () => {
    let kept: liveClient.KeptFile<unknown>[] = []
    vi.spyOn(liveClient, 'fetchKept').mockImplementation(async () => kept as never)
    const save = vi.spyOn(liveClient, 'saveKept').mockImplementation(async (_s, _k, file) => {
      kept = [...kept.filter((k) => k.id !== file.id), { ...file, rev: 'r' }]
      return 'r'
    })
    const remove = vi.spyOn(liveClient, 'deleteKept').mockImplementation(async (_s, _k, id) => void (kept = kept.filter((k) => k.id !== id)))
    drafts().mockResolvedValue({ reply: 'Fine.', unchanged: true, remember: 'Labels are in Portuguese.', provenance: draft.provenance })
    open({ workflow: triage })
    ask('Labels are always in Portuguese.')
    const note = within(await screen.findByRole('region', { name: 'A note to keep' }))
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(note.getByRole('button', { name: 'Edit first' }))
    const field = screen.getByRole('textbox', { name: 'New note' })
    expect(field).toHaveValue('Labels are in Portuguese.')
    fireEvent.change(field, { target: { value: 'Labels and titles are in Portuguese.' } })
    fireEvent.click(within(screen.getByRole('region', { name: 'Notes of the project' })).getByRole('button', { name: 'Keep note' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'A note to keep' })).not.toBeInTheDocument())
    expect(save.mock.calls[0][2]).toMatchObject({ rev: '', value: { text: 'Labels and titles are in Portuguese.' } })

    fireEvent.click(button('Notes of the project'))
    fireEvent.click(button('Delete: Labels and titles are in Portuguese.'))
    await waitFor(() => expect(remove).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('Labels and titles are in Portuguese.')).not.toBeInTheDocument())
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Labels and titles are in Portuguese.')).toBeInTheDocument()
    expect(screen.queryByText('Note deleted')).not.toBeInTheDocument()
  })

  it('suggests a rule once, in whatever order its words come', async () => {
    const kept = [{ id: 'n1', rev: 'r', value: { text: 'From now on, all outputs and AI texts must be in English.', at: 1 } }]
    const rule = (id: string, remember: string, more = {}) => said(id, `ask ${id}`, { result: { reply: id, unchanged: true, remember, provenance: draft.provenance }, ...more })
    act(() => {
      useAssistant.setState({
        conversations: [talk('c1', 'triage', [
          rule('t1', 'All texts must be in English from now on.'),
          rule('t2', 'Use short names.'),
          rule('t3', 'Names: use short ones.', { noted: 'no' }),
          rule('t4', 'Short names, use them.'),
          rule('t5', 'Short names, use them.'),
          rule('t6', 'All texts must be in Portuguese.'),
        ])],
        current: { [JSON.stringify([useLive.getState().serverUrl, 'triage'])]: 'c1' },
      })
    })
    vi.spyOn(liveClient, 'fetchKept').mockResolvedValue(kept as never)
    await act(() => loadNotes(useLive.getState().serverUrl))
    open({ workflow: triage })
    expect(screen.getAllByRole('region', { name: 'A note to keep' }).map((r) => r.querySelector('p')!.lastChild!.textContent)).toEqual([
      'Short names, use them.',
      'All texts must be in Portuguese.',
    ])
    expect(saysNoMore('Write tests.', 'Never write tests.')).toBe(false)
  })

  it('says when the permission could not be saved, and stays off', async () => {
    vi.spyOn(liveClient, 'saveSettings').mockRejectedValue(new Error('disk full'))
    open({ workflow: triage })
    await context()
    const look = await screen.findByRole('switch', { name: 'Can look at the project' })
    fireEvent.click(look)
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved: disk full')
    expect(look).not.toBeChecked()
  })

  it('shows each thing the model opened or was refused, and does not call it an attempt', async () => {
    let say: (p: liveClient.AuthorProgress) => void = () => {}
    let end: (d: liveClient.AuthorDraft) => void = () => {}
    vi.spyOn(liveClient, 'draftWorkflow').mockImplementation((_s, _b, _signal, onProgress) => {
      say = (p) => act(() => onProgress?.(p))
      return new Promise((resolve) => (end = resolve))
    })
    open({ workflow: triage })
    ask('Why did it fail?')
    await waitFor(() => expect(liveClient.draftWorkflow).toHaveBeenCalled())
    const sent: liveClient.AuthorProgress = { kind: 'sent', attempt: 1, attempts: 3, messages: [] }
    say(sent)
    say({ kind: 'answered', attempt: 1, attempts: 3, inputTokens: 90, outputTokens: 10 })
    say({
      kind: 'opened',
      plan: ['Read the format', 'Fix the step'],
      attempt: 1,
      attempts: 3,
      opened: [
        { name: 'file docs/a.md', bytes: 2000, cut: true },
        { name: 'file .env', refused: 'it can hold secrets' },
      ],
    })
    expect(within(screen.getByRole('list', { name: 'Plan' })).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Read the format', 'Fix the step'])
    expect(screen.getByRole('status')).toHaveTextContent('Reading what it opened')
    expect(screen.getByText('Read file docs/a.md')).toBeInTheDocument()
    expect(screen.getByText('Did not open file .env: it can hold secrets')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('status'))
    expect(screen.getByText('Opened file docs/a.md, only the start')).toBeInTheDocument()
    expect(screen.getByText('Did not open file .env: it can hold secrets')).toBeInTheDocument()
    say(sent)
    expect(screen.getByRole('status')).toHaveTextContent(/^Waiting for gpt-4\.1$/)
    expect(screen.getByText('Sent what it opened')).toBeInTheDocument()
    await act(async () => end({ ...draft, provenance: { ...draft.provenance, cachedTokens: 40 } }))
    expect(screen.getByText(/^150 tokens \(40 reused\), \$0\.01\d*, opened 1$/)).toBeInTheDocument()
  })

  it('keeps what is written while it works, and sends it next (REQ-AUTHOR-18)', async () => {
    let end: (d: liveClient.AuthorDraft) => void = () => {}
    const call = vi.spyOn(liveClient, 'draftWorkflow').mockImplementation(() => new Promise((resolve) => (end = resolve)))
    open({ workflow: triage })
    ask('First.')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1))
    const write = (text: string) => {
      fireEvent.change(message(), { target: { value: text } })
      fireEvent.click(button('Send next'))
    }
    write('Second.')
    write('Third.')
    const queue = within(screen.getByRole('region', { name: 'Waiting to be sent' }))
    expect(queue.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Second.', 'Third.'])
    fireEvent.click(button('Do not send: Third.'))
    expect(message()).toHaveValue('')
    await act(async () => end(draft))
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1]).toMatchObject({ description: 'Second.', draft: draft.draft })
    expect(screen.queryByRole('region', { name: 'Waiting to be sent' })).not.toBeInTheDocument()
    await act(async () => end(draft))
  })

  it('asks about one part of a draft, also a step only the draft has (REQ-AUTHOR-19)', async () => {
    const wf = { ...(workflow as object), nodes: [...steps, { id: 'check', tool: { toolName: 'git', input: { op: 'status' } } }] } as never
    const call = vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue({
      ...draft,
      draft: { ...draft.draft!, workflow: wf },
      changes: [{ op: 'added', target: 'node check', detail: 'git status' }, { op: 'changed', target: 'budget', concern: 'budget', detail: 'maxCostUsd 2' }],
    })
    open({ workflow: triage })
    ask('Check it.')
    fireEvent.click(await screen.findByRole('button', { name: 'Change this: Check' }))
    expect(target()).toHaveValue('step check')
    expect(message()).toHaveFocus()
    ask('Use diff.')
    await waitFor(() => expect(call.mock.calls[1]?.[1]).toMatchObject({ step: 'check' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Change this: Budget' }))
    expect(target()).toHaveValue('all')
    expect(message()).toHaveValue('Budget: ')
  })

  it('takes back the last change it saved, while nothing was saved since (REQ-CTRL-12)', async () => {
    drafts()
    vi.spyOn(liveClient, 'acceptDraft').mockResolvedValue({ id: 'triage', hash: 'h2', versions: [{ hash: 'h1' }, { hash: 'h2' }] } as never)
    const restore = vi.spyOn(liveClient, 'restoreLibraryVersion').mockResolvedValue({} as never)
    const { onSaved } = open({ workflow: triage })
    ask('Tighten the criteria.')
    fireEvent.click(await screen.findByRole('button', { name: 'Save to Triage' }))
    await screen.findByRole('button', { name: 'Versions' })
    // Another version is open: going back would lose it.
    expect(screen.queryByRole('button', { name: 'Undo this change' })).not.toBeInTheDocument()
    act(() => useWorkspace.setState({ documents: [{ id: 'triage', libraryId: 'triage', libraryHash: 'h2' }] as never }))
    fireEvent.click(button('Undo this change'))
    expect(await screen.findByText('You saved this, and went back to the version before it')).toBeInTheDocument()
    expect(restore).toHaveBeenCalledWith(expect.anything(), 'triage', 'h1', 'h2')
    expect(onSaved).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Undo this change' })).not.toBeInTheDocument()
  })

  // REQ-AUTHOR-17
  describe('tests a step', () => {
    const plan = { source: 'run-1', startedAt: '2026-12-27T10:00:00Z', model: 'gpt-4.1', maxCostUsd: 2 }
    const audit = {
      nodes: { classify: { state: 'succeeded', content: btoa('{"label":"bug"}') } },
      spentCostUsd: 0.01,
    } as never

    async function saveDraft() {
      vi.spyOn(liveClient, 'acceptDraft').mockResolvedValue({ id: 'triage' } as never)
      vi.mocked(liveClient.fetchStepTestPlan).mockImplementation(async (_s, _w, step) => {
        if (step === 'classify') return plan
        throw new Error('the step "read" changed since that run')
      })
      const call = drafts()
      open({ workflow: triage })
      ask('Tighten the criteria.')
      fireEvent.click(await screen.findByRole('button', { name: 'Save to Triage' }))
      return call
    }

    it('only when the person asks, waits for an approval, and gives AI the result once', async () => {
      vi.mocked(liveClient.fetchSettings).mockResolvedValue({ assistantReads: ['openai'] } as never)
      const start = vi.spyOn(liveClient, 'startStepTest').mockResolvedValue('test-1')
      const progress = vi.spyOn(liveClient, 'fetchProgress').mockResolvedValue({ state: 'paused', running: false })
      vi.spyOn(liveClient, 'fetchAudit').mockResolvedValue(audit)
      const call = await saveDraft()
      const test = await screen.findByRole('button', { name: 'Test Classify' })
      expect(screen.getByText(/^gpt-4\.1 · up to \$2 · with the run of /)).toBeInTheDocument()
      expect(screen.getByText(/^Cannot be tested alone now: Save\. Reason: the step "read" changed/)).toBeInTheDocument()
      expect(start).not.toHaveBeenCalled()

      fireEvent.click(test)
      expect(await screen.findByText('Classify waits for your approval')).toBeInTheDocument()
      expect(call).toHaveBeenCalledTimes(1)
      call.mockResolvedValue({ reply: 'It works.', unchanged: true, provenance: draft.provenance })
      progress.mockResolvedValue({ state: 'succeeded', running: false })
      expect(await screen.findByText('It works.', undefined, { timeout: 3000 })).toBeInTheDocument()
      expect(start.mock.calls).toEqual([[expect.anything(), 'triage', 'classify']])
      expect(call).toHaveBeenCalledTimes(2)
      expect(call.mock.calls[1][1]).toMatchObject({ step: 'classify' })
      expect(call.mock.calls[1][1].context).toContainEqual({
        name: 'Test of Classify',
        content: expect.stringMatching(/run test-1[^]*ended: succeeded[^]*\{"label":"bug"\}/),
      })
      // It can be tested again, and it does not start by itself.
      expect(button('Test again: Classify')).toBeEnabled()
      expect(start).toHaveBeenCalledTimes(1)
    })

    it('leaves the result with the person when AI may not read the project', async () => {
      vi.spyOn(liveClient, 'startStepTest').mockResolvedValue('test-2')
      vi.spyOn(liveClient, 'fetchProgress').mockResolvedValue({ state: 'succeeded', running: false })
      vi.spyOn(liveClient, 'fetchAudit').mockResolvedValue(audit)
      const strict = worker('a')
      strict.contract.successCriteria = ['One label only.']
      act(() => rememberWorker(useLive.getState().serverUrl, dirOf(null), strict))
      const call = await saveDraft()
      fireEvent.click(await screen.findByRole('button', { name: 'Test Classify' }))
      const about = await screen.findByRole('button', { name: 'Ask AI about the result' })
      expect(screen.getByText('{"label":"bug"}')).toBeInTheDocument()
      // Ended is not the same as right: the person has what to compare it with.
      expect(screen.getByText(/nobody checked the answer yet/)).toBeInTheDocument()
      expect(screen.getByText('One label only.')).toBeInTheDocument()
      fireEvent.click(button('Say what is wrong'))
      expect(target()).toHaveValue('step classify')
      expect(message()).toHaveValue('The test of Classify returned something wrong: ')
      // Allowed only after the test, it still waits for the person.
      vi.spyOn(liveClient, 'saveSettings').mockResolvedValue({} as never)
      await context()
      fireEvent.click(await screen.findByRole('switch', { name: 'Can look at the project' }))
      await waitFor(() => expect(screen.getByRole('switch', { name: 'Can look at the project' })).toBeChecked())
      expect(call).toHaveBeenCalledTimes(1)
      fireEvent.click(about)
      await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
      await screen.findByRole('button', { name: 'Discard' })
    })

    it('does not send a result again when the person takes the request back', async () => {
      vi.mocked(liveClient.fetchSettings).mockResolvedValue({ assistantReads: ['openai'] } as never)
      vi.spyOn(liveClient, 'startStepTest').mockResolvedValue('test-3')
      vi.spyOn(liveClient, 'fetchProgress').mockResolvedValue({ state: 'succeeded', running: false })
      vi.spyOn(liveClient, 'fetchAudit').mockResolvedValue(audit)
      const call = await saveDraft()
      const test = await screen.findByRole('button', { name: 'Test Classify' })
      call.mockRejectedValue(new Error('no connection'))
      fireEvent.click(test)
      expect(await screen.findByText('no connection')).toBeInTheDocument()
      fireEvent.click(button('Edit'))
      await waitFor(() => expect(screen.queryByText('no connection')).not.toBeInTheDocument())
      expect(call).toHaveBeenCalledTimes(2)
    })
  })

  it('picks a model from one list and remembers it', async () => {
    const call = drafts()
    const { onOpenSettings } = open({ localServers: [{ id: 'ollama', label: 'Ollama', models: ['qwen'] } as never] })
    const picker = screen.getByRole('combobox', { name: 'Model that writes the draft' })
    fireEvent.change(picker, { target: { value: 'add' } })
    expect(onOpenSettings).toHaveBeenCalled()
    fireEvent.change(picker, { target: { value: JSON.stringify(['ollama', 'qwen']) } })
    ask('Classify an issue.')
    await waitFor(() => expect(call.mock.calls[0]?.[1]).toMatchObject({ provider: 'ollama', model: 'qwen', maxTokens: 30000 }))
    expect(localStorage.getItem('wee.assistant-model')).toContain('qwen')
    await screen.findByRole('button', { name: 'Discard' })
  })
})
