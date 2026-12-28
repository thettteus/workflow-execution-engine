import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Audit } from '../core/audit'
import { emptyLive } from '../core/live'
import { useLive } from '../liveStore'
import { RunControls } from './RunControls'

const original = {
  cancel: useLive.getState().cancel,
  retry: useLive.getState().retry,
  reexecute: useLive.getState().reexecute,
  clearNodeCache: useLive.getState().clearNodeCache,
}

afterEach(() => {
  useLive.setState({ live: emptyLive(), audit: null, connected: false, recorded: undefined, ...original })
})

function seedTerminal(state: 'succeeded' | 'failed' | 'cancelled' | 'paused') {
  useLive.setState({
    live: { ...emptyLive(['a']), executionId: 'e1', state },
    audit: { executionId: 'e1', workflow: { nodes: [{ id: 'a' }] } } as unknown as Audit,
    connected: false,
  })
}

describe('RunControls', () => {
  it('renders nothing without a current execution', () => {
    const { container } = render(<RunControls />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows Cancel while a run is connected/in flight', () => {
    const cancel = vi.fn(async () => undefined)
    useLive.setState({
      live: { ...emptyLive(['a']), executionId: 'e1', state: 'running' },
      audit: { executionId: 'e1', workflow: { nodes: [{ id: 'a' }] } } as unknown as Audit,
      connected: true,
      cancel,
    })
    render(<RunControls />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(cancel).toHaveBeenCalled()
    // No resume/re-run while still running.
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument()
  })

  it('offers only to skip ahead in a recording: the server has no such run (REQ-UI-27)', () => {
    const skip = vi.fn()
    seedTerminal('succeeded')
    useLive.setState({ recorded: { at: '2026-12-01T10:00:00Z', skip } })
    const { container } = render(<RunControls />)
    fireEvent.click(screen.getByRole('button'))
    expect(skip).toHaveBeenCalled()
    act(() => useLive.setState({ recorded: { at: '2026-12-01T10:00:00Z' } }))
    expect(container).toBeEmptyDOMElement()
  })

  it('offers Resume for a failed run and Re-run for any terminal run', () => {
    const retry = vi.fn(async () => undefined)
    seedTerminal('failed')
    useLive.setState({ retry })
    render(<RunControls />)
    expect(screen.getByRole('button', { name: 'Re-run' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(retry).toHaveBeenCalled()
  })

  it('does not offer to resume what a person rejected: it would be rejected again', () => {
    seedTerminal('failed')
    useLive.setState((s) => ({
      live: { ...s.live, nodes: { a: { ...s.live.nodes.a, status: 'failed', rejected: true } } },
    }))
    render(<RunControls />)
    expect(screen.getByRole('button', { name: 'Re-run' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument()
  })

  it('offers no other run while this one waits for a person', () => {
    seedTerminal('paused')
    render(<RunControls />)
    expect(screen.queryByRole('button', { name: 'Re-run' })).not.toBeInTheDocument()
  })

  it('leaves the closed bar what stops a run or goes on with it', () => {
    seedTerminal('succeeded')
    const { container, rerender } = render(<RunControls brief />)
    expect(container).toBeEmptyDOMElement()
    act(() => seedTerminal('failed'))
    rerender(<RunControls brief />)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Resume'])
  })

  it('offers Re-run but not Resume for a succeeded run', () => {
    seedTerminal('succeeded')
    render(<RunControls />)
    expect(screen.getByRole('button', { name: 'Re-run' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument()
  })

  it('resumes a reconciled (cancelled) execution — the interrupted-run path', () => {
    const retry = vi.fn(async () => undefined)
    seedTerminal('cancelled')
    useLive.setState({ retry })
    render(<RunControls />)
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(retry).toHaveBeenCalled()
  })

  it('clears the run cache from the menu and says so', async () => {
    const clearNodeCache = vi.fn(async () => undefined)
    seedTerminal('succeeded')
    useLive.setState({ clearNodeCache, error: null })
    render(<RunControls />)
    fireEvent.click(screen.getByRole('button', { name: 'More run actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear run cache' }))
    expect(await screen.findByText('Run cache cleared')).toBeInTheDocument()
    expect(clearNodeCache).toHaveBeenCalled()
  })

  it('exposes an Export bundle download link for the current execution', () => {
    seedTerminal('succeeded')
    useLive.setState({ serverUrl: 'http://s' })
    render(<RunControls />)
    fireEvent.click(screen.getByRole('button', { name: 'More run actions' }))
    const link = screen.getByRole('menuitem', { name: 'Download bundle' })
    expect(link).toHaveAttribute('href', 'http://s/api/executions/e1/bundle')
  })

  it('links to what the run published, also on the closed bar (REQ-UI-62)', () => {
    seedTerminal('succeeded')
    const output = { status: 200, body: '', bodyJson: { html_url: 'https://github.com/o/r/pull/7' } }
    useLive.setState({
      audit: {
        executionId: 'e1',
        workflow: { nodes: [{ id: 'a', tool: { toolName: 'http', input: { method: 'POST' } } }] },
        nodes: { a: { state: 'succeeded', type: 'json', hash: 'h', content: btoa(JSON.stringify(output)) } },
      } as unknown as Audit,
    })
    render(<RunControls brief />)
    expect(screen.getByRole('link', { name: 'Open on github.com' })).toHaveAttribute('href', 'https://github.com/o/r/pull/7')
  })
})
