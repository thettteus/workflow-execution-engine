import { useEffect, useState } from 'react'

import { message, type Conversation, type StepTest, type Turn } from '../assistantStore'
import { ended, followTest, testStep } from '../assistantTests'
import { workflowLabel } from '../core/labels'
import { fetchStepTestPlan, type StepTestPlan } from '../liveClient'
import { useWorkspace } from '../store'
import { useWorker } from '../workerModels'
import { when } from './eval/shared'
import { Icon } from './Icon'

const states: Record<string, string> = {
  succeeded: 'ended without an error',
  failed: 'failed',
  cancelled: 'was cancelled',
  paused: 'waits for your approval',
}

type Plan = { step: string } & ({ plan: StepTestPlan } | { refused: string })

/** What a test will use: the model and its limit, and where its input comes from. */
function uses({ model, tool, maxCostUsd, startedAt }: StepTestPlan) {
  return [
    model ?? tool,
    model && (maxCostUsd ? `up to $${maxCostUsd}` : 'no cost limit'),
    startedAt && `with the run of ${when(startedAt)}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The tests of the steps a saved draft changed (REQ-AUTHOR-17). Each one starts
 *  only when the person asks for it. */
export function AssistantTests({
  conversation,
  turn,
  offers,
  tells,
  busy,
  onOpenRun,
  onTell,
  onWrong,
}: {
  conversation: Conversation
  turn: Turn
  /** It is the last saved draft: its steps can be tested. */
  offers: boolean
  /** The model gets the result of a test by itself. */
  tells: boolean
  busy: boolean
  onOpenRun: (run: string) => void
  onTell: (test: StepTest) => void
  /** The person read the result and it is not what they want. */
  onWrong: (step: string) => void
}) {
  const { server, libraryId } = conversation
  const tests = turn.tests ?? []
  const going = tests.filter((t) => !ended(t))
  const [plans, setPlans] = useState<Plan[]>([])
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string>()
  const steps = offers && libraryId ? (turn.changed ?? []).join('\n') : ''

  useEffect(() => {
    if (!steps || !libraryId) return
    let live = true
    void Promise.all(
      steps.split('\n').map((step) =>
        fetchStepTestPlan(server, libraryId, step).then(
          (plan): Plan => ({ step, plan }),
          (e): Plan => ({ step, refused: message(e) }),
        ),
      ),
    ).then((all) => live && setPlans(all))
    return () => {
      live = false
    }
  }, [server, libraryId, steps])

  useEffect(() => {
    for (const test of going) void followTest(conversation, turn, test)
  })

  async function start(step: string) {
    setError(undefined)
    setStarting(true)
    try {
      await testStep(conversation, turn, step, tells)
    } catch (e) {
      setError(message(e))
    } finally {
      setStarting(false)
    }
  }

  const can = steps ? plans.flatMap((p) => ('plan' in p ? [p] : [])) : []
  const reasons = new Map<string, string[]>()
  for (const p of steps ? plans : [])
    if ('refused' in p)
      reasons.set(p.refused, [...(reasons.get(p.refused) ?? []), workflowLabel(p.step)])
  if (tests.length === 0 && can.length === 0 && reasons.size === 0) return null

  return (
    <section className="assistant-suggested" aria-label="Tests of what changed">
      {can.length > 0 && (
        <>
          <p>
            <small>Test what changed?</small>
            One step of the saved version runs for real. Writing asks for your approval as in
            any run. {tells && 'Then AI reads the result, which is one more request.'}
          </p>
          {can.map(({ step, plan }) => (
            <div key={step} className="assistant-next">
              <button
                type="button"
                className="btn"
                disabled={starting || busy || going.length > 0}
                onClick={() => void start(step)}
              >
                <Icon name="play" />
                {tests.some((t) => t.step === step) ? 'Test again: ' : 'Test '}
                {workflowLabel(step)}
              </button>
              <small>{uses(plan)}</small>
            </div>
          ))}
        </>
      )}
      {[...reasons].map(([reason, names]) => (
        <small key={reason}>
          Cannot be tested alone now: {names.join(', ')}. Reason: {reason}.
        </small>
      ))}
      {tests.map((test) => (
        <div key={test.run} className="assistant-test">
          <p role="status">
            {workflowLabel(test.step)} {test.state ? (states[test.state] ?? test.state) : 'is running…'}
            {test.costUsd ? ` · $${test.costUsd.toFixed(4)}` : ''}
          </p>
          {test.error && <p>{test.error}</p>}
          {test.output && (
            <details open={test.state === 'succeeded'}>
              <summary>What it returned</summary>
              <pre>{test.output}</pre>
            </details>
          )}
          {test.state === 'succeeded' && <Criteria step={test.step} />}
          <div className="assistant-next">
            <button type="button" className="btn" onClick={() => onOpenRun(test.run)}>
              <Icon name="view" />
              {test.state === 'paused' ? 'Review it' : 'Open the test'}
            </button>
            {offers && ended(test) && (
              <button type="button" className="btn" disabled={busy} onClick={() => onTell(test)}>
                <Icon name="ai" />
                Ask AI about the result
              </button>
            )}
            {offers && test.state === 'succeeded' && (
              <button type="button" className="btn" onClick={() => onWrong(test.step)}>
                <Icon name="edit" />
                Say what is wrong
              </button>
            )}
          </div>
        </div>
      ))}
      {error && <p role="alert">Not started: {error}</p>}
    </section>
  )
}

/** What the person compares the result with. That a step ended without an error
 *  says nothing about whether its answer is right. */
function Criteria({ step }: { step: string }) {
  const ref = useWorkspace((s) => s.nodes.find((n) => n.id === step)?.data.node.worker)
  const criteria = useWorker(ref)?.contract.successCriteria ?? []
  return (
    <div className="assistant-criteria">
      <small>
        {criteria.length > 0
          ? 'It ran, and nobody checked the answer yet. Compare it with the success criteria:'
          : 'It ran, and nobody checked the answer yet. Read it to see if it is right.'}
      </small>
      {criteria.length > 0 && (
        <ul>
          {criteria.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
