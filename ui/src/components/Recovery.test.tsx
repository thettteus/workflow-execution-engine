import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAssistant } from '../assistantStore'
import type { Audit } from '../core/audit'
import { emptyLive, type WFEvent } from '../core/live'
import type { StepWords } from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { StepRecovery } from './Recovery'
import { StepWriting } from './StepWriting'
import { Timeline } from './Timeline'

const originalRetry = useLive.getState().retry
const retry = vi.fn(async () => undefined)
const run = (status: 'failed' | 'running', events: Partial<WFEvent>[] = [], error = 'the answer has no label') => {
  const live = emptyLive(['classify'])
  useLive.setState({
    retry,
    connected: status === 'running',
    live: {
      ...live,
      executionId: 'run-1',
      state: status,
      events: events as WFEvent[],
      nodes: { classify: { ...live.nodes.classify, status, error: status === 'failed' ? error : undefined } },
    },
    audit: { executionId: 'run-1', workflow: { id: 'triage', nodes: [{ id: 'classify', worker: 'c@1.0.0' }] } } as unknown as Audit,
  })
}
const words = (said: Partial<StepWords>): StepWords => ({
  type: 'StepWriting',
  nodeId: 'classify',
  text: '',
  thinking: '',
  chars: 0,
  ...said,
})
const button = (name: string | RegExp) => screen.getByRole('button', { name })

beforeEach(() => {
  const node = { id: 'classify', worker: 'c@1.0.0' }
  useWorkspace.setState({
    workflow: { id: 'triage' } as never,
    activeDocumentId: 'triage',
    documents: [{ id: 'triage', libraryId: 'triage' }] as never,
    nodes: [{ id: 'classify', position: { x: 0, y: 0 }, data: { node } }] as never,
  })
})
afterEach(() => {
  retry.mockClear()
  useLive.setState({ live: emptyLive(), audit: null, connected: false, retry: originalRetry, writing: {} })
  useWorkspace.setState({ nodes: [], documents: [], activeDocumentId: null } as never)
  useAssistant.setState({ conversations: [], current: {} })
})

describe('what a person can do about a step that failed (REQ-UI-65)', () => {
  it('goes on from the step, or writes the request to fix it, once', () => {
    run('failed')
    render(<StepRecovery stepId="classify" />)
    fireEvent.click(button('Resume from here'))
    expect(retry).toHaveBeenCalledWith()
    fireEvent.click(button('Fix with AI'))
    fireEvent.click(button('Fix with AI'))
    expect(useAssistant.getState().conversations[0]).toMatchObject({
      step: 'classify',
      text: 'Fix this step. It failed in the last run:\nthe answer has no label',
      turns: [],
    })
  })

  it('does not offer AI for a key or a model that does not answer', () => {
    run('failed', [{ type: 'Failure', nodeId: 'classify', payload: { diagnostic: { kind: 'provider' } } }])
    render(<StepRecovery stepId="classify" />)
    expect(button('Resume from here')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Fix with AI' })).not.toBeInTheDocument()
  })

  it('offers AI only when the step is what is wrong', () => {
    const offered = (error: string) => {
      run('failed', [], error)
      const view = render(<StepRecovery stepId="classify" />)
      const found = screen.queryByRole('button', { name: 'Fix with AI' }) !== null
      view.unmount()
      return found
    }
    // The words the engine records (core/tool/http, core/engine/tool_input.go).
    for (const [error, fixable] of [
      ['node "call": tool call failed: x.test did not accept the key or token, or got none: http: request returned status 401 for https://x.test/a: no; likely fix: save a valid one in Settings, or clear it there if the address is public, then resume the run', false],
      ['node "call": X_TOKEN is not set: engine: node "call": resolving tool input: placeholder "${env:X_TOKEN}": environment variable "X_TOKEN" is not set; likely fix: save X_TOKEN in Settings, or set it where WEE starts, then resume the run', false],
      ['node "call": tool call failed: tool execution failed: http: host "x.test" is not on the workflow domain allowlist; add it under http.allow in wee.yaml; likely fix: check the tool sandbox configuration', false],
      ['node "call": tool call failed: tool execution failed: http: request failed: Get "http://nohost.invalid/x": dial tcp: lookup nohost.invalid: no such host', false],
      ['node "call": tool call failed: x.test found nothing at this address: http: request returned status 404 for https://x.test/a: no; likely fix: check the address, and that the key or token can see it if it is private', true],
      ['node "call": tool call failed: x.test did not accept the request: http: request returned status 422 for https://x.test/a: no; likely fix: correct the request of this step', true],
    ] as const)
      expect([error, offered(error)]).toEqual([error, fixable])
  })

  it('says that a step changed after the run, which keeps its own workflow', () => {
    const { nodes } = useWorkspace.getState()
    useWorkspace.setState({ nodes: [{ ...nodes[0], data: { node: { id: 'classify', worker: 'c@1.1.0' } } }] })
    run('failed')
    const { rerender } = render(<StepRecovery stepId="classify" />)
    expect(screen.getByText(/A new run uses the change/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resume from here' })).not.toBeInTheDocument()
    rerender(<StepRecovery stepId="classify" small />)
    expect(screen.getByText('Step changed')).toBeInTheDocument()

    // A step that runs a tool: the same call in another order of its fields, then another call.
    const call = (input: Record<string, unknown>) => ({ id: 'classify', tool: { toolName: 'http', input } })
    const { audit } = useLive.getState()
    act(() => useLive.setState({ audit: { ...audit!, workflow: { ...audit!.workflow, nodes: [call({ method: 'GET', url: 'a' })] } } as Audit }))
    act(() => useWorkspace.setState({ nodes: [{ ...nodes[0], data: { node: call({ url: 'a', method: 'GET' }) } }] }))
    expect(button('Resume from here')).toBeInTheDocument()
    act(() => useWorkspace.setState({ nodes: [{ ...nodes[0], data: { node: call({ url: 'b', method: 'GET' }) } }] }))
    expect(screen.getByText('Step changed')).toBeInTheDocument()
  })

  it('still offers to fix the step that failed at a limit', () => {
    run('failed', [
      { type: 'Failure', nodeId: 'classify', payload: { diagnostic: { kind: 'validation' } } },
      { type: 'BudgetExceeded', payload: { dimension: 'tokens', spentTokens: 1200, maxTokens: 1000 } },
    ])
    const { rerender } = render(<StepRecovery stepId="classify" />)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Raise to 2,000 tokens and resume', 'Fix with AI'])
    // The card has room for one: the bar above the canvas raises the limit.
    rerender(<StepRecovery stepId="classify" small />)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Fix'])
    // Once it is corrected, a higher limit would only run the old step again.
    const { nodes } = useWorkspace.getState()
    act(() => useWorkspace.setState({ nodes: [{ ...nodes[0], data: { node: { id: 'classify', worker: 'c@1.1.0' } } }] }))
    rerender(<StepRecovery stepId="classify" />)
    expect(screen.getByText(/A new run uses the change/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Raise/ })).not.toBeInTheDocument()
    // Neither do the page of the run and its bar.
    rerender(<Timeline />)
    expect(screen.getByText('Step changed')).toBeInTheDocument()
    expect(screen.getByText(/A new run uses the change/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^(Raise|Resume)/ })).not.toBeInTheDocument()
  })

  it('raises the limit a run stopped at, to an amount above what it spent', () => {
    run('failed', [{ type: 'BudgetExceeded', payload: { dimension: 'tokens', spentTokens: 1200, maxTokens: 1000 } }])
    render(<Timeline />)
    const notice = screen.getByText('The run stopped at its limit').closest('.run-notice')!
    expect(notice).toHaveTextContent('This run used 1,200 tokens, and its limit is 1,000 tokens.')
    const field = screen.getByLabelText('New limit for this run')
    expect(field).toHaveValue(2000)
    fireEvent.change(field, { target: { value: '1100' } })
    expect(button('Raise and resume')).toBeDisabled()
    fireEvent.change(field, { target: { value: '5000' } })
    fireEvent.click(button('Raise and resume'))
    expect(retry).toHaveBeenCalledWith(undefined, { maxTokens: 5000 })
  })
})

describe('an AI step while it works (REQ-UI-66)', () => {
  it('shows what the model is doing, in its own words', () => {
    run('running')
    const { rerender } = render(<StepWriting stepId="classify" />)
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the model')
    useLive.setState({ writing: { classify: words({ thinking: 'The title says crash.', chars: 21 }) } })
    rerender(<StepWriting stepId="classify" />)
    expect(screen.getByRole('status')).toHaveTextContent('Thinking')
    useLive.setState({ writing: { classify: words({ text: '{"label":', chars: 1234 }) } })
    rerender(<StepWriting stepId="classify" card="full" />)
    expect(screen.getByRole('status')).toHaveTextContent('Writing')
    expect(screen.getByText('{"label":')).toBeInTheDocument()
    expect(screen.getByText(/1,234 chars/)).toBeInTheDocument()
  })
})
