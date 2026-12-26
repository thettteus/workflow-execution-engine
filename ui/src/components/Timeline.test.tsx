import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Audit } from '../core/audit'
import { emptyLive } from '../core/live'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { budgetMessage } from '../core/budget'
import { Timeline } from './Timeline'

const originalRetry = useLive.getState().retry
const originalReexecute = useLive.getState().reexecute

afterEach(() => {
  useLive.setState({
    live: emptyLive(),
    audit: null,
    connected: false,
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

describe('budgetMessage', () => {
  it('names the limit the run crossed and by how much', () => {
    expect(budgetMessage({ dimension: 'tokens', spentTokens: 30854, maxTokens: 30000 })).toMatch(
      /^This run used 30,854 tokens\. Its budget allows 30,000\. Open Details → Budget/,
    )
    expect(budgetMessage({ dimension: 'duration', elapsedMs: 95000, maxDurationMs: 90000 })).toMatch(
      /took 95s\. Its budget allows 90s/,
    )
  })
})
