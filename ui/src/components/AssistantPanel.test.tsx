import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAssistant } from '../assistantStore'
import type { Node, Worker } from '../core/model'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { unsavedKeyOf, useUnsavedSteps } from '../workerModels'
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
const drafts = () => vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)

function ask(text: string) {
  fireEvent.change(message(), { target: { value: text } })
  fireEvent.click(button('Send'))
}

beforeEach(() => {
  vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({} as never)
  vi.spyOn(liveClient, 'fetchConnectionModels').mockResolvedValue(['gpt-4.1', 'gpt-4.1-mini'])
  // Nothing is saved yet for ai-step.
  vi.spyOn(liveClient, 'fetchWorkerVersions').mockImplementation(async (_, id) => (id === 'ai-step' ? [] : [worker('a')]))
  edit()
})

afterEach(() => {
  vi.restoreAllMocks()
  useAssistant.setState({ conversations: [], current: {}, besides: undefined, landed: undefined })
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
    expect(screen.getByText(/Saved as a new version/)).toBeInTheDocument()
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
      { name: 'Last run: failed at Classify', content: expect.stringContaining('classify: failed. over budget') },
    ])
    expect(sent.edits).toEqual([{ step: 'classify', worker: expect.objectContaining({ objective: 'Mine.' }) }])

    fireEvent.click(await screen.findByRole('button', { name: 'New' }))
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

    fireEvent.click(button('Conversations about Triage'))
    fireEvent.click(screen.getByRole('menuitem', { name: /^A change\..*draft not saved$/ }))
    expect(button('Save to Triage')).toBeEnabled()
    fireEvent.click(button('Conversations about Triage'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete this conversation' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(screen.queryByText('A change.')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Conversations about Triage' })).not.toBeInTheDocument()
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

  it('offers the whole workflow when one step was not enough', async () => {
    const call = drafts().mockResolvedValue({ ...draft, reply: 'That needs another step.', unchanged: true, changes: undefined })
    open({ workflow: triage })
    select('classify')
    ask('Add a check after it.')
    expect(await screen.findByText('That needs another step.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Draft' })).not.toBeInTheDocument()
    fireEvent.click(button('Ask for the whole workflow'))
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1]).toMatchObject({ description: 'Add a check after it.', step: undefined })
    await waitFor(() => expect(button('Send')).toBeInTheDocument())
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
