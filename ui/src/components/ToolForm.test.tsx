import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LibraryEntry } from '../core/audit'
import type { Node as WFNode } from '../core/model'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { ToolForm } from './ToolForm'

const step = (id: string) => useWorkspace.getState().nodes.find((n) => n.id === id)!.data.node

function Form({ id }: { id: string }) {
  const node = useWorkspace((s) => s.nodes.find((n) => n.id === id)!.data.node)
  return <ToolForm node={node} onChange={(next) => useWorkspace.getState().updateNodeBody(id, next)} />
}

function open(node: WFNode, commands: string[] = [], hosts: string[] = []) {
  const workflow = {
    id: 'w',
    version: '1.0.0',
    inputs: [{ name: 'url' }],
    nodes: [{ id: 'read', tool: { toolName: 'filesystem', input: { op: 'read', path: 'a' } } }, node],
    edges: [{ from: 'read', to: node.id }],
    budget: { maxCostUsd: 0, maxTokens: 0, maxDurationMs: 0, maxRetriesPerNode: 0 },
  }
  vi.spyOn(liveClient, 'fetchLibraryWorkflow').mockResolvedValue({
    entry: {} as LibraryEntry,
    workflow,
    access: { workspaceRoot: '/repo', configFile: '/repo/wee.yaml', commands, hosts, timeoutMs: 30000 },
  })
  useWorkspace.setState({ documents: [], activeDocumentId: null, nodes: [], edges: [] })
  useWorkspace.getState().importText(JSON.stringify(workflow), 'json', 'w.yaml', { id: 'w', name: 'W' })
  useLive.setState({ serverUrl: 'http://wee.test' })
  render(<Form id={node.id} />)
}

describe('ToolForm (REQ-UI-42)', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('takes a command as it is typed, and says how to allow one the workflow refuses', async () => {
    open({ id: 'run', tool: { toolName: 'terminal', input: { command: '' } } }, ['go'])
    expect(await screen.findByText(/may run go/)).toHaveTextContent('/repo/wee.yaml names under terminal.env')
    const command = screen.getByLabelText('Command')
    fireEvent.change(command, { target: { value: 'npm run "my test" ' } })
    expect(command).toHaveValue('npm run "my test" ')
    expect(step('run').tool?.input).toEqual({ command: 'npm', args: ['run', 'my test'] })
    expect(screen.getByText(/may not run npm yet/)).toBeInTheDocument()
    // jsdom has no clipboard, like a page opened over plain HTTP.
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByText('Could not copy')).toBeInTheDocument()
    expect(screen.getByText(/allow: \[go, npm\]/)).toBeInTheDocument()
    expect(screen.getByText('/repo/wee.yaml')).toBeInTheDocument()
  })

  it('gives a search its texts and its size, and leaves out a size that is not a number', () => {
    open({ id: 'find', tool: { toolName: 'filesystem', input: { op: 'search', path: 'docs', query: 'limit' } } })
    fireEvent.change(screen.getByLabelText('Words to find'), { target: { value: 'limit\nrequests' } })
    const size = screen.getByLabelText('Most characters to give')
    fireEvent.change(size, { target: { value: '60000' } })
    expect(step('find').tool?.input).toEqual({
      op: 'search', path: 'docs', query: ['limit', 'requests'], maxCharacters: 60000,
    })
    fireEvent.change(size, { target: { value: 'many' } })
    expect(step('find').tool?.input).not.toHaveProperty('maxCharacters')
  })

  it('gives a search the sections to open first, and lists the contents of a folder', () => {
    open({ id: 'find', tool: { toolName: 'filesystem', input: { op: 'search', path: 'docs', query: 'limit' } } })
    const sections = screen.getByLabelText('Sections to give first (optional)')
    fireEvent.change(sections, { target: { value: 'a.md > One\nb.md' } })
    expect(step('find').tool?.input).toEqual({
      op: 'search', path: 'docs', query: 'limit', sections: ['a.md > One', 'b.md'],
    })
    fireEvent.change(sections, { target: { value: '' } })
    expect(step('find').tool?.input).not.toHaveProperty('sections')
    const skip = screen.getByLabelText('Leave out what a search gave (optional)')
    fireEvent.change(skip, { target: { value: 'a.md:1-5' } })
    expect(step('find').tool?.input.skip).toBe('a.md:1-5')
    fireEvent.change(skip, { target: { value: '' } })
    expect(step('find').tool?.input).not.toHaveProperty('skip')
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'contents' } })
    expect(step('find').tool?.input.op).toBe('contents')
    expect(screen.getByLabelText('Folder')).toHaveValue('docs')
    expect(screen.queryByLabelText('Words to find')).toBeNull()
    expect(screen.getByLabelText('Most characters to give')).toBeInTheDocument()
  })

  it('lets Run choose the model of a search, or names one in the step (REQ-UI-72)', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([
      { id: 'local-omlx', label: 'oMLX', baseUrl: 'http://127.0.0.1:8000/v1', models: [], embeddings: ['small-embedding'] },
    ])
    open({ id: 'find', tool: { toolName: 'filesystem', input: { op: 'search', path: 'docs', query: 'limit' } } })
    // The list of a server is asked once: this one was not asked by another test.
    act(() => useLive.setState({ serverUrl: 'http://models.test' }))
    const models = within(screen.getByRole('radiogroup', { name: 'Search by meaning' }))
    const declared = () => useWorkspace.getState().meta.inputs?.map(({ name }) => name)
    expect(models.getByRole('radio', { name: /Words only/ })).toBeChecked()
    expect(screen.queryByLabelText('Text before the question')).not.toBeInTheDocument()

    // Run asks for what the step reads: the input comes and goes with the choice.
    fireEvent.click(models.getByRole('radio', { name: /Chosen in Run/ }))
    expect(step('find').tool?.input).toMatchObject({ embedding: '${input:embedding}' })
    expect(declared()).toEqual(['url', 'embedding'])

    fireEvent.click(await models.findByRole('radio', { name: 'small-embedding' }))
    expect(step('find').tool?.input).toMatchObject({ embedding: 'local-omlx:small-embedding' })
    expect(declared()).toEqual(['url'])

    fireEvent.change(screen.getByLabelText('Text before the question'), { target: { value: 'Find: ' } })
    expect(step('find').tool?.input).toMatchObject({ questionPrefix: 'Find: ' })
    fireEvent.click(models.getByRole('radio', { name: /Words only/ }))
    expect(step('find').tool?.input).toEqual({ op: 'search', path: 'docs', query: 'limit' })
  })

  it('shows what the step does without asking, and asks again on request', async () => {
    const standing = {
      key: 'k1',
      nodeId: 'save',
      mutation: { paths: ['label.txt'], text: 'content' },
      executionId: 'e1',
      approvedAt: '2026-12-25T10:00:00Z',
    }
    open({ id: 'save', tool: { toolName: 'filesystem', input: { op: 'write', path: 'label.txt', content: 'x' } } })
    const saved = await liveClient.fetchLibraryWorkflow('', 'w')
    const fetched = vi.spyOn(liveClient, 'fetchLibraryWorkflow')
    fetched.mockResolvedValue({ ...saved, entry: { ...saved.entry, standing: [standing, { ...standing, key: 'k2', nodeId: 'read' }] } })
    const askAgain = vi.spyOn(liveClient, 'askAgain').mockImplementation(async () => {
      fetched.mockResolvedValue(saved)
    })
    expect(screen.getByText('Asks you first')).toBeInTheDocument()
    fireEvent.focus(window)
    expect(await screen.findByText(/It may write to label.txt/)).toBeInTheDocument()
    expect(screen.queryByText('Asks you first')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ask again' }))
    expect(askAgain).toHaveBeenCalledWith('http://wee.test', 'w', 'k1')
    await waitFor(() => expect(screen.queryByText('Runs without asking')).toBeNull())
    expect(screen.getByText('Asks you first')).toBeInTheDocument()
  })

  it('fills a field with the result of the step before it, and clears it', () => {
    open({ id: 'save', tool: { toolName: 'filesystem', input: { op: 'write', path: 'b' } } })
    const pick = screen.getByLabelText('Insert data for Content')
    expect([...pick.querySelectorAll('option')].map((o) => o.value)).toEqual([
      '', '${read.content}', '${input:url}',
    ])
    fireEvent.change(pick, { target: { value: '${read.content}' } })
    expect(step('save').tool?.input.content).toBe('${read.content}')
    expect(screen.getByText('content from Read')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove the value of Content' }))
    expect(step('save').tool?.input.content).toBe('')
  })

  it('shows the address a run input holds, as text (REQ-UI-62)', () => {
    open({ id: 'get', tool: { toolName: 'http', input: { method: 'GET', url: '${input:url}' } } })
    expect(screen.getByText('Asked before each run.')).toBeInTheDocument()
    act(() =>
      useWorkspace.setState((s) => ({
        documents: s.documents.map((doc) => ({
          ...doc,
          runSetup: { model: null, inputs: { url: 'https://github.com/o/r/pull/7' } },
        })),
      })),
    )
    expect(screen.getByLabelText('URL')).toHaveTextContent('https://github.com/o/r/pull/7')
    expect(screen.getByText('From run input url')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('sends a JSON object as JSON and other data as text', async () => {
    open({ id: 'post', tool: { toolName: 'http', input: { method: 'POST', url: 'https://api.x.test/a' } } }, [], ['.x.test'])
    expect(await screen.findByText(/may reach .x.test/)).toBeInTheDocument()
    const data = screen.getByLabelText('Data')
    fireEvent.change(data, { target: { value: '{"a": 1}' } })
    expect(step('post').tool?.input).toMatchObject({ bodyJson: { a: 1 } })
    fireEvent.change(data, { target: { value: 'plain' } })
    expect(step('post').tool?.input).toEqual({ method: 'POST', url: 'https://api.x.test/a', body: 'plain' })
    fireEvent.change(screen.getByLabelText('Headers'), { target: { value: 'Accept: text/plain\nX' } })
    expect(step('post').tool?.input.headers).toEqual({ Accept: 'text/plain' })
    expect(screen.getByLabelText('Headers')).toHaveValue('Accept: text/plain\nX')
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'https://other.test' } })
    expect(screen.getByText(/may not reach other.test yet/)).toBeInTheDocument()
  })
})
