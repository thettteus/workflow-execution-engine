// Tests of one step that the person starts from the assistant (REQ-AUTHOR-17). A
// test is a run of its own: this follows it and keeps how it ended with the
// request that changed the step.

import { editTurn, useAssistant, type Conversation, type StepTest, type Turn } from './assistantStore'
import { contentText } from './core/audit'
import { fetchAudit, fetchProgress, startStepTest } from './liveClient'

const EVERY = 1000
// Enough of a result to see what is wrong with it.
const MOST = 4000
// Tries before a server that does not answer is left alone.
const TRIES = 10

const following = new Set<string>()
// Started here, and its result not sent to the model yet.
const untold = new Set<string>()

export const ended = (t: StepTest) => t.state !== undefined && t.state !== 'paused'

/** Whether the model should get this result by itself: once, for a test that the
 *  person started in this window. */
export const waitsToTell = (t: StepTest) => ended(t) && untold.has(t.run)
export const told = (t: StepTest) => untold.delete(t.run)

export async function testStep(c: Conversation, turn: Turn, step: string, tell: boolean) {
  const run = await startStepTest(c.server, c.libraryId!, step)
  if (tell) untold.add(run)
  editTurn(c.id, turn.id, (t) => ({
    tests: [...(t.tests ?? []).filter((other) => other.step !== step), { step, run }],
  }))
  void followTest(c, turn, { step, run })
}

/** Follows a test until it ends, also after the page was opened again. */
export async function followTest(
  { id, server }: Pick<Conversation, 'id' | 'server'>,
  turn: Pick<Turn, 'id'>,
  { step, run }: StepTest,
) {
  if (following.has(run)) return
  following.add(run)
  const known = () =>
    useAssistant
      .getState()
      .conversations.find((c) => c.id === id)
      ?.turns.find((t) => t.id === turn.id)
      ?.tests?.find((t) => t.run === run)
  const keep = (change: Partial<StepTest>) =>
    editTurn(id, turn.id, (t) => ({
      tests: t.tests?.map((other) => (other.run === run ? { ...other, ...change } : other)),
    }))
  let failed = 0
  while (known() && failed < TRIES) {
    try {
      const { state, running } = await fetchProgress(server, run)
      if (!running && state !== 'running' && state !== 'paused') {
        const audit = await fetchAudit(server, run)
        const record = audit.nodes[step]
        keep({
          state,
          costUsd: audit.spentCostUsd,
          error: record?.error,
          output: contentText(record)?.slice(0, MOST),
        })
        break
      }
      const now = running || state === 'running' ? undefined : state
      if (known()?.state !== now) keep({ state: now })
      failed = 0
    } catch {
      failed++
    }
    await new Promise((resolve) => setTimeout(resolve, EVERY))
  }
  following.delete(run)
}

/** What the model reads about a test. */
export function testNote({ step, run, state, error, output }: StepTest) {
  return [
    `The step ${step} ran alone in the run ${run}, with what the steps before it returned in an earlier run. It ended: ${state}.`,
    error && `Error: ${error}`,
    output &&
      `It returned${output.length === MOST ? `, first ${MOST} characters` : ''}:\n${output}`,
  ]
    .filter(Boolean)
    .join('\n')
}
