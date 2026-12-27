import { useId, useState } from 'react'

import { amount, raise, type LimitStop } from '../core/budget'
import { useLive } from '../liveStore'
import { useChangedSinceRun, useFixWithAI, useStoppedRun } from '../stoppedRun'
import { Icon } from './Icon'

/** What a person can do about a step that failed, beside its error: go on from
 *  it, or have AI correct it (REQ-UI-65). Small is for a card. */
export function StepRecovery({ stepId, small }: { stepId: string; small?: boolean }) {
  const { resumable, limit } = useStoppedRun()
  const failed = useLive((s) => s.live.nodes[stepId]?.status === 'failed')
  const retry = useLive((s) => s.retry)
  const changed = useChangedSinceRun(stepId)
  const fix = useFixWithAI(stepId)
  if (!failed || !resumable) return null
  const goOn = changed ? (
    <p title="This step changed after this run, which keeps the workflow it started with. A new run uses the change.">
      {small ? 'Step changed' : 'This step changed after this run. A new run uses the change.'}
    </p>
  ) : limit ? (
    // The bar beside a small card raises it.
    !small && <RaiseLimit limit={limit} brief />
  ) : (
    <button
      type="button"
      className={small ? undefined : 'btn'}
      aria-label="Resume from here"
      title="Runs this step again and goes on. Finished steps are kept. A change to the workflow needs a new run."
      onClick={() => void retry()}
    >
      <Icon name="resume" />
      {small ? 'Resume' : 'Resume from here'}
    </button>
  )
  if (!goOn && !fix) return null
  return (
    <div
      className="nodrag step-recovery"
      role="group"
      aria-label="What to do about it"
      onClick={(e) => e.stopPropagation()}
    >
      {goOn}
      {fix && (
        <button
          type="button"
          className={small ? undefined : 'btn'}
          aria-label="Fix with AI"
          title="Writes the request in the AI assistant. You read it before it is sent."
          onClick={fix}
        >
          <Icon name="ai" />
          {small ? 'Fix' : 'Fix with AI'}
        </button>
      )}
    </div>
  )
}

// What the field counts in, and how much of the limit's own unit that is.
const units = { cost: ['$', 1], tokens: ['tokens', 1], duration: ['seconds', 1000] } as const

/** Gives a run that stopped at a limit a higher one, and goes on (REQ-UI-65).
 *  Brief is one press; otherwise the person can change the amount. */
export function RaiseLimit({ limit, brief }: { limit: LimitStop; brief?: boolean }) {
  const retry = useLive((s) => s.retry)
  const [unit, size] = units[limit.dimension]
  const [typed, setTyped] = useState(() => String(limit.next / size))
  const id = useId()
  const go = (to: number) => void retry(undefined, raise(limit, to))
  if (brief)
    return (
      <button
        type="button"
        className="btn nodrag shrink-0"
        title="Only for this run. The limit of every run is in the workflow’s details."
        onClick={(e) => {
          e.stopPropagation()
          go(limit.next)
        }}
      >
        <Icon name="resume" />
        <span>
          Raise
          <span className="raise-to"> to {amount(limit.dimension, limit.next)} and resume</span>
        </span>
      </button>
    )
  const to = Number(typed) * size
  return (
    <form
      className="raise-limit"
      onSubmit={(e) => {
        e.preventDefault()
        go(to)
      }}
    >
      <label htmlFor={id}>New limit for this run</label>
      <span>
        {unit === '$' && unit}
        <input
          id={id}
          className="workspace-input"
          type="number"
          step="any"
          min={0}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        {unit !== '$' && unit}
      </span>
      <button type="submit" className="btn btn-primary" disabled={!(to > limit.spent)}>
        <Icon name="resume" />
        Raise and resume
      </button>
    </form>
  )
}
