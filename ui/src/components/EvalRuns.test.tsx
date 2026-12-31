import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { detailOf } from '../browserHistory'
import { useKeptValues } from '../kept'
import * as liveClient from '../liveClient'
import type { EvalJob, EvalReport } from '../liveClient'
import { useLive } from '../liveStore'
import { EvalRuns } from './EvalRuns'

const base = 'http://127.0.0.1:7676'

const report: EvalReport = {
  id: 'reviewer-20261208T120000-abc123',
  worker: 'reviewer@1.1.0',
  createdAt: '2026-12-08T12:00:00Z',
  agree: ['verdict'],
  maxCostUsd: 0.1,
  spentUsd: 0.004,
  reference: 'openai:gpt-4.1',
  minPassRate: 0.9,
  minAgreement: 0.8,
  cases: 2,
  partial: false,
  scores: [
    {
      provider: 'openai',
      model: 'gpt-4o-mini',
      n: 2,
      passRate: 1,
      agreement: 0.5,
      agreementLow: 0.09,
      agreementHigh: 0.91,
      meanCostUsd: 0.002,
      meanLatencyMs: 1500,
      tokens: 900,
      casesNeeded: -1,
    },
  ],
  outputs: {
    r1: {
      verdict: 'request-changes',
      score: 40,
      issues: [
        {
          severity: 'major',
          file: 'auth.go',
          line: 12,
          snippet: '+  if token == "" {\n+    return nil\n+  }',
          message: 'An empty token is accepted.',
        },
      ],
    },
    c1: { verdict: 'approve', score: 90, issues: [] },
  },
  runs: {
    'pr-review-a': { prUrl: 'https://api.github.com/repos/acme/app/pulls/12' },
    'pr-review-b': { prUrl: 'https://github.com/acme/app/pull/13' },
  },
  rows: [
    {
      executionId: 'pr-review-a',
      node: 'review',
      reference: 'openai:gpt-4.1',
      referenceHash: 'r1',
      provider: 'openai',
      model: 'gpt-4o-mini',
      status: 'passed',
      referenceValues: ['request-changes'],
      values: ['approve'],
      outputHash: 'c1',
      agree: false,
      costUsd: 0.002,
      tokens: 450,
      latencyMs: 1400,
    },
    {
      executionId: 'pr-review-b',
      node: 'review',
      reference: 'openai:gpt-4.1',
      referenceHash: 'r2',
      provider: 'openai',
      model: 'gpt-4o-mini',
      status: 'passed',
      referenceValues: ['approve'],
      values: ['approve'],
      agree: true,
      costUsd: 0.002,
      tokens: 450,
      latencyMs: 1600,
    },
  ],
  recommendation:
    'No candidate reaches a 90% pass rate and 80% agreement. Keep the current model.',
}

const running: EvalJob = {
  id: 'eval-1',
  state: 'running',
  request: {
    worker: 'reviewer@1.1.0',
    reference: 'openai:gpt-4.1',
    candidates: ['openai:gpt-4o-mini'],
    agree: ['verdict'],
    maxCostUsd: 0.1,
  },
  startedAt: '2026-12-08T12:00:00Z',
  done: 1,
  total: 2,
  spentUsd: 0.002,
  rows: [],
}

describe('EvalRuns', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useLive.setState({ serverUrl: base })
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([
      {
        id: 'local-mlx',
        label: 'MLX',
        baseUrl: 'http://127.0.0.1:8080/v1',
        models: ['qwen'],
      },
    ])
    vi.spyOn(liveClient, 'fetchEvalSources').mockResolvedValue([
      {
        worker: 'reviewer@1.1.0',
        invocations: 3,
        inputs: 2,
        references: ['openai:gpt-4.1', 'openai:gpt-4o-mini'],
        fields: ['issues', 'score', 'verdict'],
        comparable: ['score', 'verdict'],
        objective: 'Review a pull request',
        steps: ['pr-review / review'],
      },
    ])
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({
      providerKeyEnv: { openai: 'MY_OPENAI_KEY' },
      connections: [
        // The same server as the local one found running: not listed twice.
        {
          id: 'local',
          label: 'Local model',
          kind: 'model-provider',
          type: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:8080/v1/',
        },
      ],
    })
  })

  it('starts an evaluation with the chosen step, reference, fields, candidates, and cap', async () => {
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({
      jobs: [],
      reports: [],
    })
    vi.spyOn(liveClient, 'fetchConnectionModels').mockImplementation(
      async (_base, provider) =>
        provider === 'openai' ? ['gpt-4.1', 'gpt-4o-mini'] : [],
    )
    const start = vi.spyOn(liveClient, 'startEval').mockResolvedValue(running)
    vi.spyOn(liveClient, 'fetchEvalJob').mockResolvedValue(running)
    render(<EvalRuns onOpenSourceRun={async () => true} />)

    fireEvent.click(
      await screen.findByRole('button', { name: 'New evaluation' }),
    )
    // Step 1: the step is named as on the canvas, with what it does.
    expect(
      screen.getByRole('radio', {
        name: /pr-review \/ review\s*Review a pull request/,
      }),
    ).toBeChecked()
    const next = screen.getByRole('button', { name: 'Next' })
    // Two models answered the recorded runs: the user must choose one, and is told why Next waits.
    expect(next).toBeDisabled()
    expect(next).toHaveAccessibleDescription(
      'Choose whose answers to compare against.',
    )
    fireEvent.change(screen.getByLabelText('Compare against the answers of'), {
      target: { value: 'openai:gpt-4.1' },
    })
    fireEvent.click(next)

    // Step 2: models come grouped by where they run, with what each needs.
    const local = await screen.findByRole('group', {
      name: 'MLX, on this computer',
    })
    expect(within(local).getByText(/Free/)).toBeInTheDocument()
    // Each list arrives by itself.
    const openai = await screen.findByRole('group', { name: 'OpenAI' })
    expect(
      await within(openai).findByText(/Uses the key in MY_OPENAI_KEY/),
    ).toBeInTheDocument()
    expect(
      await within(openai).findByRole('checkbox', { name: 'gpt-4o-mini' }),
    ).toBeInTheDocument()
    // The reference is not offered as a candidate.
    expect(
      within(openai).queryByRole('checkbox', { name: 'gpt-4.1' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Next' }),
    ).toHaveAccessibleDescription('Pick at least one model.')
    expect(
      screen.queryByRole('group', { name: 'Local model' }),
    ).not.toBeInTheDocument()
    fireEvent.click(within(local).getByRole('checkbox', { name: 'qwen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    // Step 3: one sentence says what will happen before anything is sent.
    expect(
      screen.getByText(/will send the 2 recorded inputs of/),
    ).toHaveTextContent('(2 calls)')
    expect(
      screen.getByText(
        'Every model you picked is free, so nothing will be spent.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'verdict' })).toBeChecked()
    // A list never matches word for word: it is shown, not offered for comparison.
    expect(
      screen.queryByRole('checkbox', { name: 'issues' }),
    ).not.toBeInTheDocument()
    expect(screen.getByText(/issues is a list or text/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start evaluation' }))

    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(base, {
        worker: 'reviewer@1.1.0',
        reference: 'openai:gpt-4.1',
        candidates: ['local-mlx:qwen'],
        agree: ['verdict'],
        executions: undefined,
        maxCostUsd: 0.1,
      }),
    )
    expect(
      await screen.findByRole('progressbar', { name: 'Answers received' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Evaluation in progress', {
        exact: false,
      }),
    ).toBeInTheDocument()
  })

  it('cancels a running evaluation', async () => {
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({
      jobs: [running],
      reports: [],
    })
    const cancel = vi
      .spyOn(liveClient, 'cancelEval')
      .mockResolvedValue(undefined)
    render(<EvalRuns onOpenSourceRun={async () => true} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(cancel).toHaveBeenCalledWith(base, 'eval-1')
  })

  it('shows the results of an evaluation that ended while its page was closed', async () => {
    const place = { kind: 'job', id: running.id }
    useKeptValues.setState({ [detailOf('evaluations')]: place })
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({
      jobs: [{ ...running, state: 'done', reportId: report.id }],
      reports: [],
    })
    vi.spyOn(liveClient, 'fetchEvalReport').mockResolvedValue(report)
    render(<EvalRuns onOpenSourceRun={async () => true} />)
    expect(
      await screen.findByRole('article', { name: 'openai:gpt-4o-mini' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Evaluation failed/)).not.toBeInTheDocument()
    // The same place, so Back leaves it in one step.
    expect(useKeptValues.getState()[detailOf('evaluations')]).toBe(place)
  })

  it('says when an evaluation is not on this server', async () => {
    useKeptValues.setState({
      [detailOf('evaluations')]: { kind: 'job', id: 'eval-of-another-workspace' },
    })
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({ jobs: [], reports: [] })
    render(<EvalRuns onOpenSourceRun={async () => true} />)
    expect(
      await screen.findByText('This evaluation is not on this server.'),
    ).toBeInTheDocument()
  })

  it('opens a saved report, filters its cases, and links each case to its recorded run', async () => {
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({
      jobs: [],
      reports: [
        {
          id: report.id,
          worker: report.worker,
          createdAt: report.createdAt,
          reference: report.reference,
          candidates: ['openai:gpt-4o-mini'],
          cases: 2,
          spentUsd: 0.004,
          maxCostUsd: 0.1,
          partial: false,
          recommendation: report.recommendation,
          results: [{ candidate: 'openai:gpt-4o-mini', cases: 2, agreed: 1 }],
        },
      ],
    })
    const fetchReport = vi
      .spyOn(liveClient, 'fetchEvalReport')
      .mockResolvedValue(report)
    const start = vi.spyOn(liveClient, 'startEval')
    const onOpenSourceRun = vi.fn(async () => true)
    render(<EvalRuns onOpenSourceRun={onOpenSourceRun} />)

    expect(await screen.findByText('gpt-4o-mini')).toBeInTheDocument()
    expect(screen.getByText('1/2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'View results' }))
    await waitFor(() =>
      expect(fetchReport).toHaveBeenCalledWith(base, report.id),
    )
    expect(start).not.toHaveBeenCalled()

    const card = await screen.findByRole('article', {
      name: 'openai:gpt-4o-mini',
    })
    expect(within(card).getByText('1 of 2 answers match')).toBeInTheDocument()
    expect(within(card).getByRole('img', { name: /^50% matched\. The real share is likely / })).toBeInTheDocument()
    // Two cases cannot conclude anything, and the screen says so.
    expect(
      screen.getByText(/2 cases is too few to conclude anything/),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Not enough evidence to switch'),
    ).toBeInTheDocument()
    // Different answers first: only the case where the verdicts differ, named by its pull request.
    expect(
      screen.getByRole('button', { name: 'Different answer (1)' }),
    ).toHaveAttribute('aria-pressed', 'true')
    // Both full answers side by side, each issue with the code it points at.
    const differ = screen.getByRole('article', { name: 'acme/app#12' })
    expect(
      within(differ).getByText('gpt-4.1 would request changes. gpt-4o-mini would approve.'),
    ).toBeInTheDocument()
    expect(
      within(within(differ).getByRole('region', { name: 'gpt-4.1' })).getByText('Request changes'),
    ).toBeInTheDocument()
    expect(within(differ).getByText('Different verdict')).toBeInTheDocument()
    expect(
      within(differ).getByText('An empty token is accepted.'),
    ).toBeInTheDocument()
    expect(within(differ).getByText(/if token == ""/)).toBeInTheDocument()
    expect(within(differ).getByText('auth.go Line 12')).toBeInTheDocument()
    expect(
      screen.queryByRole('article', { name: 'acme/app#13' }),
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'All (2)' }))
    expect(
      within(screen.getByRole('article', { name: 'acme/app#13' })).getByRole('link', {
        name: 'Read the change on github.com',
      }),
    ).toHaveAttribute('href', 'https://github.com/acme/app/pull/13/files')
    fireEvent.click(
      screen.getByRole('button', { name: 'Open recorded run pr-review-b' }),
    )
    expect(onOpenSourceRun).toHaveBeenCalledWith('pr-review-b')
  })

  it('opens a report from before the reference and thresholds were recorded', async () => {
    // JSON leaves out what is undefined.
    const old = { ...report, reference: undefined, minAgreement: undefined, minPassRate: undefined }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      new Response(
        JSON.stringify(
          String(url).endsWith(report.id)
            ? { ...old, recommendation: 'Proposed, not applied: gpt-4o-mini' }
            : [],
        ),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({ jobs: [], reports: [] })
    useKeptValues.setState({ 'detail evaluations': { kind: 'report', id: report.id } })
    render(<EvalRuns onOpenSourceRun={async () => true} />)
    const card = await screen.findByRole('article', { name: 'openai:gpt-4o-mini' })
    expect(within(card).getByText('80% needed')).toBeInTheDocument()
    expect(screen.getByText('Not enough evidence to switch')).toBeInTheDocument()
    expect(screen.getAllByText('gpt-4.1').length).toBeGreaterThan(0)
  })

  it('opens a partial report, counts unreviewed disagreements and reports failed actions', async () => {
    const summary = {
      id: report.id,
      worker: report.worker,
      createdAt: report.createdAt,
      reference: report.reference,
      candidates: ['openai:gpt-4o-mini'],
      cases: 2,
      spentUsd: 0.004,
      maxCostUsd: 0.1,
      partial: false,
      recommendation: report.recommendation,
      results: [{ candidate: 'openai:gpt-4o-mini', cases: 2, agreed: 1 }],
    }
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({ jobs: [], reports: [summary] })
    // An agreeing case was reviewed; the one disagreement was not.
    vi.spyOn(liveClient, 'fetchEvalReport').mockResolvedValue({
      ...report,
      partial: true,
      notRun: 2,
      annotations: [
        { executionId: 'pr-review-b', node: 'review', group: 'g', cohort: 'c', expected: 'A', source: 'human', reason: 'ok' },
      ],
    })
    vi.spyOn(liveClient, 'fetchEvalLabeledReport').mockRejectedValue(new Error('labeled report has no independent annotations yet'))
    render(<EvalRuns onOpenSourceRun={vi.fn(async () => true)} />)
    fireEvent.click(await screen.findByRole('button', { name: 'View results' }))

    const review = await screen.findByRole('button', { name: 'Review next (1)' })
    expect(screen.getByText(/This evaluation hit its spend limit.*2 answers were not requested/)).toBeInTheDocument()
    const proof = screen.getByRole('region', { name: 'Proof progress' })
    expect(within(proof).getByText('0 / 3 disagreements reviewed')).toBeInTheDocument()
    expect(within(proof).getByText('2 / 15 reference cases recorded')).toBeInTheDocument()
    expect(within(proof).getByText('Review in progress')).toBeInTheDocument()

    fireEvent.click(review)
    expect(screen.getByRole('button', { name: 'Needs review (1)' })).toHaveAttribute('aria-pressed', 'true')

    const saveAnnotation = vi.spyOn(liveClient, 'saveEvalAnnotation').mockImplementation(
      async (_base, _reportId, annotation) => [annotation],
    )
    const card = screen.getByRole('article', { name: 'acme/app#12' })
    // Each choice says which model made it, and its letter chooses it.
    expect(within(card).getByRole('button', { name: /^Approve\s*gpt-4o-mini/ })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: /^Comment\s*No model said this/ })).toBeInTheDocument()
    fireEvent.keyDown(card.querySelector('summary')!, { key: 'a' })
    const why = within(card).getByRole('textbox', { name: 'Why this verdict is right' })
    expect(within(card).getByRole('button', { name: 'Save verdict' })).toBeDisabled()
    fireEvent.change(why, {
      target: { value: 'The full context confirms this verdict.' },
    })
    fireEvent.keyDown(why, { key: 'Enter', metaKey: true })
    expect(await screen.findByText('Verdict saved for acme/app#12.')).toBeInTheDocument()
    expect(saveAnnotation).toHaveBeenCalledWith(
      base,
      report.id,
      expect.objectContaining({
        expected: 'A',
        reason: 'The full context confirms this verdict.',
        observed: { 'openai:gpt-4o-mini': 'A' },
      }),
    )
    expect(screen.queryByRole('article', { name: 'acme/app#12' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reviewed (1)' }))
    expect(screen.getByRole('button', { name: 'Saved' })).toBeDisabled()
    expect(screen.getByText('Verdict saved.')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Why this verdict is right' }), {
      target: { value: 'Edited reason.' },
    })
    expect(screen.getByText('Unsaved changes.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
    expect(saveAnnotation).toHaveBeenCalledTimes(1)

    // jsdom has no clipboard: the ID is shown instead of silently dropped.
    const choose = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: 'Report options' }))
      fireEvent.click(screen.getByRole('menuitem', { name }))
    }
    choose('Copy report ID')
    expect(await screen.findByText(`Clipboard unavailable. Report ID: ${report.id}`)).toBeInTheDocument()

    choose('Download labeled report')
    expect(
      await screen.findByText('Could not download the labeled report: labeled report has no independent annotations yet'),
    ).toBeInTheDocument()
  })

  it('explains where everything comes from before anything has run, and points to the Editor', async () => {
    vi.spyOn(liveClient, 'fetchEvalSources').mockResolvedValue([])
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({
      jobs: [],
      reports: [],
    })
    const onOpenEditor = vi.fn()
    render(
      <EvalRuns
        onOpenSourceRun={async () => true}
        onOpenEditor={onOpenEditor}
      />,
    )

    expect(
      await screen.findByText(/No AI step has run in this workspace yet/),
    ).toBeInTheDocument()
    expect(
      screen.getByText('The questions: your past runs'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('The models: this computer or a provider'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'New evaluation' }),
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Go to the Editor and run a workflow',
      }),
    )
    expect(onOpenEditor).toHaveBeenCalled()
  })

  it('names a model whose every call failed instead of scoring it', async () => {
    vi.spyOn(liveClient, 'fetchEvalHistory').mockResolvedValue({
      jobs: [],
      reports: [
        {
          id: report.id,
          worker: report.worker,
          createdAt: report.createdAt,
          reference: report.reference,
          candidates: [],
          cases: 1,
          spentUsd: 0,
          maxCostUsd: 0.1,
          partial: false,
          recommendation: '',
          results: [],
        },
      ],
    })
    const failed: EvalReport = {
      ...report,
      cases: 1,
      scores: [
        {
          ...report.scores[0],
          n: 0,
          passRate: 0,
          agreement: 0,
          agreementLow: 0,
          agreementHigh: 0,
        },
      ],
      rows: [
        {
          ...report.rows[0],
          status: 'error',
          error: 'openai: OPENAI_API_KEY is not set',
          values: undefined,
          outputHash: undefined,
        },
      ],
    }
    vi.spyOn(liveClient, 'fetchEvalReport').mockResolvedValue(failed)
    render(<EvalRuns onOpenSourceRun={async () => true} />)
    fireEvent.click(await screen.findByRole('button', { name: 'View results' }))
    const card = await screen.findByRole('article', {
      name: 'openai:gpt-4o-mini',
    })
    expect(within(card).getByText('No answers')).toBeInTheDocument()
    expect(
      within(card).getByText('openai: OPENAI_API_KEY is not set'),
    ).toBeInTheDocument()
    expect(within(card).queryByText(/0 of 0/)).not.toBeInTheDocument()
  })
})
