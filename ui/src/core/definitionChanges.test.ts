import { describe, expect, it } from 'vitest'

import type { ExecutionSummary } from './audit'
import { definitionChanges, lastThatWorked, withFile } from './definitionChanges'
import type { Worker, Workflow } from './model'

const workflow = (worker: string) =>
  ({ id: 'wf', version: '1.0.0', nodes: [{ id: 'review', worker }], edges: [] }) as unknown as Workflow
const worker = (version: string, objective: string) =>
  ({ id: 'reviewer', version, objective }) as Worker

const lines = (files: ReturnType<typeof definitionChanges>, type: string) =>
  files.flatMap((f) =>
    f.hunks.flatMap((h) => h.changes.filter((c) => c.type === type).map((c) => c.content.trim())),
  )

describe('definitionChanges', () => {
  it('names each file that differs, and leaves out the ones that do not', () => {
    const files = definitionChanges(
      {
        workflow: workflow('reviewer@1.0.0'),
        workers: [worker('1.0.0', 'Review the code.'), { ...worker('1.0.0', 'x'), id: 'same' }],
        inputs: { prUrl: 'one' },
      },
      {
        workflow: workflow('reviewer@1.0.1'),
        workers: [worker('1.0.1', 'Review the diff.'), { ...worker('1.0.0', 'x'), id: 'same' }],
        inputs: { prUrl: 'two' },
      },
    )
    expect(files.map((f) => [f.name, f.type])).toEqual([
      ['workflow.yaml', 'modify'],
      ['reviewer.worker.yaml', 'modify'],
      ['inputs.yaml', 'modify'],
    ])
    expect(lines(files, 'delete')).toEqual([
      'worker: reviewer@1.0.0',
      'version: 1.0.0',
      'objective: Review the code.',
      'prUrl: one',
    ])
  })

  it('tells a step that is new from one that is gone, and nothing from the same', () => {
    const a = { workers: [worker('1.0.0', 'a')] }
    expect(definitionChanges({ workers: [] }, a)[0].type).toBe('add')
    expect(definitionChanges(a, { workers: [] })[0].type).toBe('delete')
    expect(definitionChanges(a, { workers: [worker('1.0.0', 'a')], inputs: {} })).toEqual([])
  })
})

describe('withFile', () => {
  const whole = {
    ...worker('1.0.0', 'Review the code.'),
    constraints: [],
    tools: [],
    contextPolicy: { mode: 'full' },
    contract: { goal: 'g', outputSchema: {}, successCriteria: [], rules: [], maxRetries: 1 },
    model: { provider: 'openai', model: 'm' },
  } as unknown as Worker
  const definition = {
    workflow: workflow('reviewer@1.0.0'),
    workers: [whole, { ...whole, id: 'same' }],
  }
  const [step] = definitionChanges({ workers: [] }, { workers: [definition.workers[0]] })

  it('reads back what a person wrote in a file, and nothing else changes', () => {
    const edited = withFile(definition, step.name, step.after!.replace('the code', '"the diff"'))
    expect(edited.workers[0].objective).toBe('Review "the diff".')
    expect(edited.workers[1]).toBe(definition.workers[1])
    expect(edited.workflow).toBe(definition.workflow)
    const empty = withFile(definition, 'workflow.yaml', 'id: wf\nversion: 1.0.0\nnodes: []\nedges: []\n')
    expect(empty.workflow?.nodes).toEqual([])
  })

  it.each([
    ['a text that is not YAML', step.name, 'id: [a', /line 1/],
    ['another id', step.name, step.after!.replace('id: reviewer', 'id: other'), /Keep id: reviewer/],
    ['an empty file', step.name, '', /Keep id/],
    ['a step without its parts', step.name, 'id: reviewer\nversion: 1.0.0', /required property/],
    ['a workflow without its steps', 'workflow.yaml', 'id: wf\nversion: 1.0.0', /lists of nodes/],
  ])('refuses %s', (_, name, text, why) => {
    expect(() => withFile(definition, name, text)).toThrow(why)
  })
})

describe('lastThatWorked', () => {
  const run = (id: string, startedAt: string, state = 'succeeded', more = {}) =>
    ({ id, workflow: 'wf', workflowPath: 'a/workflow.yaml', state, startedAt, ...more }) as ExecutionSummary

  it('takes the latest success of the same workflow from before the run', () => {
    const runs = [
      run('later', '2026-12-05T10:00:00Z'),
      run('this', '2026-12-04T10:00:00Z', 'failed'),
      run('copy', '2026-12-03T10:00:00Z', 'succeeded', { workflowPath: 'b/workflow.yaml' }),
      run('failed', '2026-12-03T09:00:00Z', 'failed'),
      // 09:00 in this zone is after 11:00 in the next one.
      run('latest', '2026-12-02T09:00:00-03:00'),
      run('older', '2026-12-02T11:00:00Z'),
    ]
    expect(lastThatWorked(runs, 'this')?.id).toBe('latest')
    expect(lastThatWorked(runs, 'older')).toBeUndefined()
    expect(lastThatWorked(runs, 'unknown')).toBeUndefined()
  })
})
