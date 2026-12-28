import { useState, type ReactNode } from 'react'

import type { Attempt, Turn } from '../assistantStore'
import { duration, exactMoney } from '../core/chartData'
import { workflowLabel } from '../core/labels'
import { aboutTokens } from '../core/tokens'
import { useNow } from '../core/now'
import type { PartialAnswer } from '../core/partialAnswer'
import { Icon } from './Icon'
import { Words } from './Words'

const count = new Intl.NumberFormat('en')
const characters = (n: number) => `${count.format(n)} chars`

const parts: Record<string, string> = {
  reply: 'its reply',
  workers: 'the AI steps',
  nodes: 'the steps',
  edges: 'the order of the steps',
  inputs: 'the inputs',
  budget: 'the limits',
  defaults: 'the defaults',
  removedSteps: 'the steps to remove',
  look: 'what it wants to open',
  plan: 'its plan',
  ask: 'a question for you',
  remember: 'a note to suggest',
}

const fields: Record<string, string> = {
  objective: 'instructions',
  constraints: 'rules',
  contextPolicy: 'what it reads',
  contract: 'answer and criteria',
  model: 'model',
  tools: 'tools',
  tool: 'tool',
}

/** Where the answer is, in the words of the step's settings. */
function writingWhat({ part, id, field }: PartialAnswer = { reply: '' }) {
  if (id) {
    const what = field && fields[field]
    return `Writing ${workflowLabel(id)}${what ? `: ${what}` : ''}`
  }
  return `Writing ${(part && parts[part]) ?? 'the answer'}`
}

const ends: Record<Turn['state'], string> = {
  working: 'Working',
  done: 'Worked for',
  stopped: 'Stopped after',
  failed: 'Failed after',
  interrupted: 'The page closed before the answer',
}

/** The one line that says what the assistant is doing, or did. */
function headline(turn: Turn) {
  if (turn.state !== 'working') return ends[turn.state]
  const attempt = turn.attempts.at(-1)
  // Opening something is not an attempt to answer.
  const tries = turn.attempts.filter((a) => !a.opened).length
  const step = !attempt
    ? 'Preparing the request'
    : attempt.opened
      ? 'Reading what it opened'
    : attempt.problems
      ? 'Reading the result'
      : attempt.answeredAt
        ? 'Checking the answer'
        : attempt.wrote > 0
          ? writingWhat(turn.partial)
          : attempt.thought > 0
            ? 'Thinking'
            : `Waiting for ${turn.model}`
  return tries > 1
    ? `${step} (attempt ${tries} of ${turn.allowed})`
    : step
}

/** What the assistant did for one request: a line that says what it is doing, its
 *  plan and what it opens. Every call, with the exact words, is one press away. */
export function AssistantTrace({ turn }: { turn: Turn }) {
  const working = turn.state === 'working'
  const now = useNow(working, 1000)
  const [chosen, setChosen] = useState<boolean>()
  const open = chosen ?? false
  const total = turn.result?.provenance
  const tokens = total
    ? total.inputTokens + total.outputTokens
    : turn.attempts.reduce((sum, a) => sum + (a.tokens ?? 0), 0)
  const cost =
    total?.costUsd ?? turn.attempts.reduce((sum, a) => sum + (a.costUsd ?? 0), 0)
  const things = turn.attempts.flatMap((a) => a.opened ?? [])
  const read = things.filter((o) => !o.refused)
  const opened = read.length
  const plan = turn.attempts.findLast((a) => a.plan?.length)?.plan
  const took = duration((turn.endedAt ?? now) - turn.startedAt)
  const planned = plan && (
    <ol className="assistant-plan" aria-label="Plan">
      {plan.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  )
  return (
    <>
    <details className="assistant-trace" data-state={turn.state} open={open}>
      <summary
        onClick={(e) => {
          e.preventDefault()
          setChosen(!open)
        }}
      >
        <span role="status">{headline(turn)}</span>
        {turn.state !== 'interrupted' && (
          <time aria-hidden={working}>{took}</time>
        )}
        {!working && tokens > 0 && (
          <small>
            {count.format(tokens)} tokens
            {total?.cachedTokens ? ` (${count.format(total.cachedTokens)} reused)` : ''},{' '}
            {exactMoney(cost)}
            {opened > 0 && `, opened ${opened}`}
          </small>
        )}
      </summary>
      {open && planned}
      {open && <ol>
        {turn.attempts.length === 0 && working && (
          <Line state="running" label="Reading the workflow as it is on screen" />
        )}
        {turn.attempts.map((attempt, i) => (
          <AttemptLines
            key={i}
            attempt={attempt}
            turn={turn}
            now={now}
            before={turn.attempts[i - 1]}
            last={i === turn.attempts.length - 1}
          />
        ))}
      </ol>}
    </details>
    {working && !open && (planned || things.length > 0) && (
      <div className="assistant-doing">
        {planned}
        {opened > 0 && <p>Read {read.map((o) => o.name).join(', ')}</p>}
        {things.map(
          (o) => o.refused && <p key={o.name}>{`Did not open ${o.name}: ${o.refused}`}</p>,
        )}
      </div>
    )}
    </>
  )
}

function AttemptLines({
  attempt: a,
  turn,
  now,
  before,
  last,
}: {
  attempt: Attempt
  turn: Turn
  now: number
  before?: Attempt
  last: boolean
}) {
  const running = last && turn.state === 'working'
  const writing = running && !a.answeredAt
  const answered = a.answeredAt
    ? `${count.format(a.tokens ?? 0)} tokens, ${exactMoney(a.costUsd ?? 0)}`
    : ''
  return (
    <>
      <Line
        state="done"
        label={
          !before
            ? `Sent to ${turn.model}: ${['workflow', ...turn.with.map((name) => name.toLowerCase())].join(', ')}`
            : before.opened
              ? 'Sent what it opened'
              : 'Sent the problems back'
        }
        value={characters(a.sent)}
      >
        {[
          a.parts?.map(({ name, bytes }) => `${name}: ${aboutTokens(bytes)}`).join('\n'),
          a.messages?.map((m) => `[${m.role}]\n${m.content}`).join('\n\n'),
        ]
          .filter(Boolean)
          .join('\n\n') || undefined}
      </Line>
      {a.known?.map((o) => (
        <Line
          key={o.name}
          state="done"
          label={`Opened again: ${o.name}${o.cut ? ', only the start' : ''}`}
          value={`${count.format(o.bytes ?? 0)} bytes`}
        />
      ))}
      {(writing || a.firstAt) && (
        <Line
          state={a.firstAt ? 'done' : 'running'}
          label={a.firstAt ? 'First words' : 'Waiting for the first words'}
          value={duration((a.firstAt ?? now) - a.sentAt)}
        />
      )}
      {a.thought > 0 && (
        <Line
          state={writing && a.wrote === 0 ? 'running' : 'done'}
          label={writing && a.wrote === 0 ? 'Thinking' : 'Thought'}
          value={characters(a.thought)}
          live={writing && a.wrote === 0}
        >
          {a.thinking}
        </Line>
      )}
      {(a.wrote > 0 || a.answeredAt) && (
        <Line
          state={writing ? 'running' : 'done'}
          label={
            writing
              ? writingWhat(turn.partial)
              : a.opened
                ? 'Asked to open something first'
                : 'Wrote the answer'
          }
          value={answered || characters(a.wrote)}
          live={writing}
        >
          {a.text}
        </Line>
      )}
      {a.opened?.map((o) => (
        <Line
          key={o.name}
          state={o.refused ? 'problem' : 'done'}
          label={
            o.refused
              ? `Did not open ${o.name}: ${o.refused}`
              : `Opened ${o.name}${o.cut ? ', only the start' : ''}`
          }
          value={o.refused ? undefined : `${count.format(o.bytes ?? 0)} bytes`}
        />
      ))}
      {a.answeredAt && !a.opened && (running || a.problems) && (
        <Line
          state={!a.problems ? 'running' : a.problems.length ? 'problem' : 'done'}
          label={
            !a.problems
              ? 'Checking the answer against the workflow'
              : a.problems.length === 0
                ? 'Checked the structure: the steps fit together'
                : `Checked: ${a.problems.length} ${a.problems.length === 1 ? 'problem' : 'problems'}`
          }
          live={Boolean(a.problems?.length)}
        >
          {a.problems?.length ? a.problems.join('\n') : undefined}
        </Line>
      )}
    </>
  )
}

/** One thing that happened. The exact words are under it, open while they
 *  arrive. */
function Line({
  state,
  label,
  value,
  live = false,
  children,
}: {
  state: 'running' | 'done' | 'problem'
  label: string
  value?: string
  live?: boolean
  children?: string
}) {
  const [chosen, setChosen] = useState<boolean>()
  const open = chosen ?? live
  const line: ReactNode = (
    <>
      <i data-state={state} aria-hidden="true">
        {state === 'done' && <Icon name="check" />}
        {state === 'problem' && <Icon name="close" />}
      </i>
      <span>{label}</span>
      {value && <small>{value}</small>}
    </>
  )
  return (
    <li>
      {children ? (
        <details open={open}>
          <summary
            onClick={(e) => {
              e.preventDefault()
              setChosen(!open)
            }}
          >
            {line}
          </summary>
          {open && <Words text={children} follow={live} />}
        </details>
      ) : (
        <p>{line}</p>
      )}
    </li>
  )
}
