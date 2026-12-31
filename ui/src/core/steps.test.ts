import { describe, expect, it } from 'vitest'
import {
  whatItReads,
  asksFirst,
  describeStep,
  joinCommand,
  notAllowed,
  outputsOf,
  readReference,
  renameReferences,
  splitCommand,
  stepActions,
  stepLook,
} from './steps'

describe('steps', () => {
  it('names the inputs a step reads before the results', () => {
    const policy = { mode: 'parent-only', params: { inputs: ['question'] } }
    expect(whatItReads(policy, ['find-passages'])).toBe('Question, Find Passages')
    expect(whatItReads(policy, [])).toBe('Question')
    expect(whatItReads({ mode: 'none' }, ['find-passages'])).toBe('Nothing')
  })

  it('knows which steps ask a person before they act (REQ-UI-69)', () => {
    const asks = (toolName: string, input: Record<string, unknown>) =>
      asksFirst({ id: 's', tool: { toolName, input } })
    expect(asks('filesystem', { op: 'write' })).toBe(true)
    expect(asks('terminal', { command: 'npm' })).toBe(true)
    expect(asks('git', { op: 'commit' })).toBe(true)
    expect(asks('git', { op: 'branch', name: 'fix' })).toBe(true)
    expect(asks('http', { method: 'POST' })).toBe(true)
    expect(asks('filesystem', { op: 'read' })).toBe(false)
    expect(asks('filesystem', { op: 'search' })).toBe(false)
    expect(asks('git', { op: 'diff' })).toBe(false)
    expect(asks('git', { op: 'branch' })).toBe(false)
    expect(asks('http', { method: 'GET' })).toBe(false)
    expect(asksFirst({ id: 's', worker: 'w@1.0.0' })).toBe(false)
  })

  it('describes each tool step in words and says what it still needs', () => {
    const say = (toolName: string, input: Record<string, unknown>) =>
      describeStep({ id: 's', tool: { toolName, input } })
    expect(say('filesystem', { op: 'read', path: 'a.txt' })).toEqual({
      action: 'Read a file',
      target: 'a.txt',
      exact: true,
    })
    expect(say('filesystem', { op: 'write', path: '${pick.path}' })).toMatchObject({
      action: 'Write a file',
      target: 'Path from Pick',
      exact: false,
    })
    expect(say('filesystem', { op: 'list', path: '.' }).target).toBe('The workspace folder')
    expect(say('filesystem', { op: 'search', path: 'docs', query: 'limit' })).toMatchObject({
      action: 'Search documents', target: 'docs', needs: undefined,
    })
    expect(say('filesystem', { op: 'contents', path: 'docs' })).toMatchObject({ action: 'List pages and headings', target: 'docs' })
    expect(say('filesystem', { op: 'search', path: 'docs', query: ['', '${pick.lines}'] }).needs).toBeUndefined()
    expect(say('filesystem', { op: 'search', path: 'docs', query: [''] }).needs).toBe('Type the words to find')
    expect(say('terminal', { command: 'npm', args: ['test'] })).toMatchObject({ action: 'Run a command', target: 'npm test' })
    expect(say('http', { method: 'POST', url: 'https://api.test/x' })).toMatchObject({ action: 'Send to a URL', target: 'api.test/x' })
    expect(say('git', { op: 'commit' }).needs).toBe('Write the message')
    expect(say('git', { op: 'branch' }).action).toBe('List branches')
    expect(say('git', { op: 'add', paths: ['a.go', 'b.go'] })).toMatchObject({ action: 'Stage files', target: 'a.go, b.go' })
    // A tool of the person's own has only its name.
    expect(say('jira', { op: 'read', key: 'A-1' })).toMatchObject({ action: 'jira', needs: undefined })
    // Only an AI step, or an action with nothing left to fill in, starts ready.
    const waiting = stepActions.filter((a) => a.tool && describeStep({ id: a.id, tool: a.tool }).needs)
    expect(waiting.map((a) => a.id)).toEqual([
      'read-file', 'search-documents', 'write-file', 'run-command', 'get-url', 'send-to-url', 'git-add', 'git-commit',
    ])
  })

  it('says the value of a run input once it is known (REQ-UI-62)', () => {
    const step = { id: 's', tool: { toolName: 'http', input: { method: 'GET', url: '${input:pr}' } } }
    expect(describeStep(step, { pr: 'https://github.com/o/r/pull/7' }).target).toBe('github.com/o/r/pull/7')
    expect(describeStep(step, { pr: '' }).target).toBe('Run input pr')
  })

  it('checks a rewritten address where it goes, not where it came from', () => {
    const urlRewrite = [{ match: 'x', replace: 'https://api.github.com/repos/$1' }]
    const step = { id: 's', tool: { toolName: 'http', input: { url: '${input:pr}', urlRewrite } } }
    expect(notAllowed(step, { commands: [], hosts: ['github.com'] })).toEqual({ list: 'http', name: 'api.github.com' })
    expect(notAllowed(step, { commands: [], hosts: ['api.github.com'] })).toBeNull()
    const plain = { id: 's', tool: { toolName: 'http', input: { url: '${input:pr}' } } }
    expect(notAllowed(plain, { commands: [], hosts: [] })).toBeNull()
  })

  it('tells an AI step from every tool step', () => {
    expect(stepLook({ id: 'a', worker: 'a@1.0.0' })).toMatchObject({ kind: 'ai', icon: 'ai' })
    for (const { tool } of stepActions.filter((a) => a.tool))
      expect(stepLook({ id: 'a', tool })).toMatchObject({ kind: 'tool' })
    expect(stepLook({ id: 'a' }).kind).toBe('invalid')
  })

  it('splits a command line and joins it back without changing it', () => {
    expect(splitCommand('go test ./... -run "My Test"')).toEqual({
      command: 'go',
      args: ['test', './...', '-run', 'My Test'],
    })
    for (const args of [['a b', "it's", 'say "hi"', '', 'C:\\x', '${read.content}']])
      expect(splitCommand(joinCommand('echo', args))).toEqual({ command: 'echo', args })
    expect(splitCommand('')).toEqual({ command: '', args: [] })
  })

  it('reads references and names what a step hands over', () => {
    expect(readReference('${input:url}')).toBe('run input url')
    expect(readReference('${env:TOKEN:-}')).toBe('environment variable TOKEN')
    expect(readReference('see ${read.content}')).toBeNull()
    expect(outputsOf({ id: 'r', tool: { toolName: 'filesystem', input: { op: 'read' } } })).toEqual(['content'])
    for (const op of ['contents', 'search'])
      expect(outputsOf({ id: 's', tool: { toolName: 'filesystem', input: { op } } })).toEqual(['content', 'matches'])
  })

  it('renames a step in the references of other steps', () => {
    const renamed = renameReferences(
      {
        id: 'w',
        tool: { toolName: 'http', input: { url: '${old.url}', headers: { A: '${older.x}' }, list: ['${old}'] } },
        contextPolicy: { mode: 'artifacts', params: { artifacts: ['old', 'b'] } },
        revise: 'old',
      },
      'old',
      'new',
    )
    expect(renamed.tool?.input).toEqual({ url: '${new.url}', headers: { A: '${older.x}' }, list: ['${new}'] })
    expect(renamed.contextPolicy?.params?.artifacts).toEqual(['new', 'b'])
    expect(renamed.revise).toBe('new')
  })
})
