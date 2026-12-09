import { describe, expect, it } from 'vitest'

import { groupModelFamilies } from './modelSelection'

describe('groupModelFamilies', () => {
  it('groups GPT families in numeric order and sorts models inside each family', () => {
    expect(
      groupModelFamilies(['gpt-5.5', 'gpt-4o', 'gpt-6-preview', 'gpt-4.1']),
    ).toEqual([
      { label: 'GPT-4', models: ['gpt-4.1', 'gpt-4o'] },
      { label: 'GPT-5', models: ['gpt-5.5'] },
      { label: 'GPT-6', models: ['gpt-6-preview'] },
    ])
  })

  it('keeps non-GPT ids in an Other models group', () => {
    expect(groupModelFamilies(['qwen3:4b', 'claude-sonnet-4-5'])).toEqual([
      { label: 'Other models', models: ['claude-sonnet-4-5', 'qwen3:4b'] },
    ])
  })
})
