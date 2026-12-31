import { describe, expect, it } from 'vitest'

import type { Node, Worker } from './model'
import { needsOf } from './needs'

const header = (value: string) => ({ headers: { Authorization: value } })
const rewrite = [{ match: '^https://github.com/(.*)$', replace: 'https://api.github.com/repos/$1' }]
const nodes: Node[] = [
  { id: 'fetch', tool: { toolName: 'http', input: { method: 'GET', url: '${input:pr}', urlRewrite: rewrite, ...header('${env:GH_TOKEN:-}') } } },
  { id: 'review', worker: 'r@1.0.0' },
  { id: 'publish', tool: { toolName: 'http', input: { method: 'POST', url: '${input:pr}', urlRewrite: rewrite, ...header('${env:GH_TOKEN}') } } },
  { id: 'test', tool: { toolName: 'terminal', input: { command: 'npm', args: ['test'] } } },
  { id: 'ping', tool: { toolName: 'http', input: { method: 'GET', url: '${input:hook}', body: { base: '${connection:ci.baseUrl}' } } } },
]
const worker = {
  model: { provider: 'openai', model: 'small', cascade: [{ provider: 'anthropic', model: 'big' }] },
} as unknown as Worker
const list = (options: Parameters<typeof needsOf>[2]) => needsOf(nodes, () => worker, options)

describe('needsOf (REQ-UI-62)', () => {
  it('finds the models, keys, sites, commands and folder a workflow uses', () => {
    const found = list({ access: { hosts: ['api.github.com'], commands: [] }, inputs: { hook: 'https://ci.test/x' } })
    expect(found.map(({ kind, name }) => `${kind} ${name}`)).toEqual([
      'model openai',
      'model anthropic',
      'key GH_TOKEN',
      'connection ci',
      'site api.github.com',
      'site ci.test',
      'command npm',
      'folder ',
    ])
    expect(found[1]).toMatchObject({ models: [], fallbacks: ['big'], steps: ['review'] })
    // One step can go without the key, the other cannot.
    expect(found[2]).toMatchObject({ steps: ['publish'], optional: ['fetch'] })
    expect(found[4]).toMatchObject({ steps: ['fetch'], sends: ['publish'], allowed: true })
    expect(found[5].allowed).toBe(false)
    expect(found[6].allowed).toBe(false)
  })

  it('takes the model of the run in place of the ones of the steps', () => {
    const models = list({ model: { provider: 'local', model: 'm' } }).filter((n) => n.kind === 'model')
    expect(models).toMatchObject([{ name: 'local', models: ['m'], fallbacks: [] }])
  })

  it('needs both when the run keeps the models that steps name (REQ-MODEL-07)', () => {
    const plain = { model: {} } as Worker
    const models = needsOf(
      [...nodes, { id: 'write', worker: 'w@1.0.0' }],
      (ref) => (ref === 'w@1.0.0' ? plain : worker),
      { model: { provider: 'local', model: 'm', keepStepModels: true } },
    ).filter((n) => n.kind === 'model')
    expect(models).toMatchObject([
      { name: 'openai', steps: ['review'] },
      { name: 'anthropic', steps: ['review'] },
      { name: 'local', models: ['m'], steps: ['write'] },
    ])
  })

  it('says nothing about a site or a rule it does not know', () => {
    const found = list({})
    expect(found.some((n) => n.name === 'ci.test')).toBe(false)
    expect(found.find((n) => n.kind === 'site')?.allowed).toBeUndefined()
  })
})
