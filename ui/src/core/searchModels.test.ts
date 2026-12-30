import { describe, expect, it } from 'vitest'

import type { Node } from './model'
import { searchModelsOf } from './searchModels'

const step = (id: string, input: Record<string, string>, toolName = 'filesystem') =>
  ({ id, tool: { toolName, input } }) as unknown as Node

describe('searchModelsOf (REQ-UI-72)', () => {
  it('lists each model once, with the steps that call it, and says who chooses it', () => {
    expect(
      searchModelsOf([
        step('find', { op: 'search', embedding: '${input:embedding}', reranker: 'local-omlx:r' }),
        step('again', { op: 'search', embedding: '${input:embedding}' }),
        step('words', { op: 'search' }),
        step('read', { op: 'read', embedding: 'local-omlx:e' }),
        step('call', { op: 'search', embedding: 'local-omlx:e' }, 'http'),
        { id: 'ai', worker: 'a@1.0.0' } as Node,
      ]),
    ).toEqual([
      { use: 'embedding', input: 'embedding', steps: ['find', 'again'] },
      { use: 'reranker', model: 'local-omlx:r', steps: ['find'] },
    ])
  })
})
