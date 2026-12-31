import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Audit } from '../core/audit'
import { emptyLive } from '../core/live'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { Timeline } from './Timeline'

const originalRetry = useLive.getState().retry
const originalReexecute = useLive.getState().reexecute

afterEach(() => {
  useLive.setState({
    live: emptyLive(),
    audit: null,
    connected: false,
    recorded: undefined,
    retry: originalRetry,
    reexecute: originalReexecute,
  })
  useWorkspace.setState({ nodes: [], edges: [], fileName: null })
})

describe('Timeline run controls', () => {
  it('shows the recorded output with every workflow tab closed (REQ-UI-24)', () => {
    useWorkspace.setState({ nodes: [] })
    useLive.setState({
      live: { ...emptyLive(['read-fixture']), executionId: 'exec-history', state: 'succeeded' },
      audit: {
        executionId: 'exec-history',
        workflow: { nodes: [{ id: 'read-fixture' }] },
        nodes: { 'read-fixture': { state: 'succeeded', hash: 'recorded-hash', type: 'json', content: btoa('{"found":true}') } },
      } as unknown as Audit,
      connected: false,
    })

    render(<Timeline />)
    const step = screen.getByRole('button', { name: /^read-fixture, / })
    fireEvent.click(step)
    expect(screen.getByRole('region', { name: 'Recorded step output' })).toBeInTheDocument()
    expect(screen.getByText(/recorded-hash/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'read-fixture.json')

    fireEvent.keyDown(step, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Recorded step output' })).not.toBeInTheDocument()
    expect(step).toHaveFocus()
  })

  it('says that a recording is one, open or closed (REQ-UI-27)', () => {
    useLive.setState({
      live: { ...emptyLive(['one']), executionId: 'recorded-1', state: 'succeeded' },
      recorded: { at: '2026-12-01T10:00:00Z' },
    })
    const { rerender } = render(<Timeline onToggleCollapsed={() => {}} />)
    expect(screen.getByText('This is a recording. Nothing runs now.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Re-run' })).not.toBeInTheDocument()
    rerender(<Timeline collapsed onToggleCollapsed={() => {}} />)
    expect(screen.getByRole('button', { name: /Recorded run: Succeeded/ })).toBeInTheDocument()
  })

  it('switches to the output of another step in one press', () => {
    const output = (text: string) => ({ state: 'succeeded', hash: text, type: 'markdown', content: btoa(text) })
    useLive.setState({
      live: { ...emptyLive(['one', 'two']), executionId: 'exec-1', state: 'succeeded' },
      audit: {
        executionId: 'exec-1',
        workflow: { nodes: [{ id: 'one' }, { id: 'two' }] },
        nodes: { one: output('first'), two: output('second') },
      } as unknown as Audit,
    })
    render(<Timeline />)
    // What a mouse does: press, which focuses, then click.
    const press = (step: HTMLElement) => {
      fireEvent.pointerDown(step)
      act(() => step.focus())
      fireEvent.click(step)
    }
    press(screen.getByRole('button', { name: /^one, / }))
    expect(screen.getByText('first')).toBeInTheDocument()
    press(screen.getByRole('button', { name: /^two, / }))
    expect(screen.getByText('second')).toBeInTheDocument()
    press(screen.getByRole('button', { name: /^two, / }))
    expect(screen.queryByText('second')).not.toBeInTheDocument()
  })

  it('opens the failed step on the page of a run, with its error once', () => {
    useLive.setState({
      live: {
        ...emptyLive(['fetch', 'review']),
        executionId: 'exec-failed',
        state: 'failed',
        nodes: {
          fetch: { id: 'fetch', status: 'succeeded' },
          review: { id: 'review', status: 'failed' },
        },
      } as unknown as ReturnType<typeof emptyLive>,
      audit: {
        executionId: 'exec-failed',
        workflow: { id: 'demo', nodes: [{ id: 'fetch' }, { id: 'review' }] },
        nodes: { review: { state: 'failed', error: 'no such file' } },
      } as unknown as Audit,
      connected: false,
    })

    render(<Timeline page={{ onBack: () => {}, backLabel: 'Orchestrator', onShowStep: () => {} }} />)
    expect(screen.getByRole('heading', { name: 'Failed at Review' })).toBeInTheDocument()
    expect(screen.getAllByText('no such file')).toHaveLength(1)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByText('no such file')).not.toBeInTheDocument()
  })

  it('shows what a run was given and the models it called (REQ-UI-73)', () => {
    const search = { toolName: 'filesystem', input: { op: 'search', embedding: '${input:embedding}', reranker: '${input:reranker}' } }
    useLive.setState({
      live: { ...emptyLive(['find', 'answer']), executionId: 'exec-1', state: 'succeeded' },
      audit: {
        executionId: 'exec-1',
        inputs: { question: 'Why?', embedding: 'local-omlx:e', reranker: '' },
        workflow: { id: 'demo', nodes: [{ id: 'find', tool: search }, { id: 'answer', worker: 'a@1.0.0' }] },
        workers: { 'a@1.0.0': { model: { provider: 'local-omlx', model: 'qwen' } } },
        nodes: { find: { state: 'succeeded' } },
        events: [{ nodeId: 'find', type: 'ToolResult', payload: { record: { search: { passages: 9, given: [] } } } }],
      } as unknown as Audit,
      connected: false,
    })
    render(<Timeline page={{ onBack: () => {}, backLabel: 'Orchestrator', onShowStep: () => {} }} />)
    const fact = (name: string) => screen.getByText(name, { selector: 'dt' }).nextElementSibling
    expect(fact('Question')).toHaveTextContent('Why?')
    expect(fact('AI steps')).toHaveTextContent('local-omlx:qwen')
    expect(fact('Search by meaning')).toHaveTextContent('local-omlx:e')
    expect(fact('Best passages first')).toHaveTextContent('Off')

    fireEvent.click(screen.getByRole('button', { name: /^find, / }))
    expect(screen.getByText('How it searched')).toBeInTheDocument()
    expect(screen.getByText('0 of 9 passages')).toBeInTheDocument()
  })

  it('says that a person stopped the run, not that something broke', () => {
    useLive.setState({
      live: {
        ...emptyLive(['push']),
        executionId: 'exec-1',
        state: 'failed',
        nodes: {
          push: {
            ...emptyLive(['push']).nodes.push,
            status: 'failed',
            rejected: true,
            error: 'You rejected this change: too risky',
          },
        },
      },
    })
    render(<Timeline />)
    const notice = screen.getByText('Stopped at Push').closest('.run-notice')
    expect(notice).toHaveAttribute('data-tone', 'neutral')
    expect(notice).toHaveTextContent('You rejected this change: too risky. The step changed nothing.')
    expect(screen.queryByText('Push failed')).not.toBeInTheDocument()
  })

  it('says how a run stands with its limit, until the limit is raised', () => {
    const told = (...events: object[]) => {
      useLive.setState({
        live: { ...emptyLive(['a']), executionId: 'exec-1', state: 'succeeded', events: events as never },
      })
      const view = render(<Timeline />)
      const notice = document.querySelector('.run-notice')?.textContent
      view.unmount()
      return notice
    }
    const near = { type: 'BudgetWarning', payload: { thresholdPct: 80 } }
    expect(told(near)).toBe('Close to the limitThis run used 80% of one of its limits.')
    expect(told(near, { type: 'BudgetRaised', payload: { maxTokens: 9 } })).toBeUndefined()
    expect(told(near, { type: 'BudgetWarning', payload: { dimension: 'tokens' } })).toMatch(
      /^The last steps passed the limitThis run went over its tokens limit/,
    )
  })

  it('Resume continues a failed execution via the durable retry action', () => {
    const retry = vi.fn(async () => undefined)
    useLive.setState({
      live: { ...emptyLive(['review']), executionId: 'exec-1', state: 'failed' },
      audit: { executionId: 'exec-1', workflow: { nodes: [{ id: 'review' }] } } as unknown as Audit,
      connected: false,
      retry,
    })

    render(<Timeline />)
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))

    expect(retry).toHaveBeenCalled()
  })

  it('Re-run re-executes a finished execution as a new run', () => {
    const reexecute = vi.fn(async () => undefined)
    useLive.setState({
      live: { ...emptyLive(['review']), executionId: 'exec-2', state: 'succeeded' },
      audit: { executionId: 'exec-2', workflow: { nodes: [{ id: 'review' }] } } as unknown as Audit,
      connected: false,
      reexecute,
    })

    render(<Timeline />)
    fireEvent.click(screen.getByRole('button', { name: 'Re-run' }))

    expect(reexecute).toHaveBeenCalled()
  })
})
