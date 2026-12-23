import { describe, expect, it } from 'vitest'
import {
  describeStep,
  joinCommand,
  outputsOf,
  readReference,
  renameReferences,
  splitCommand,
  stepActions,
  stepLook,
} from './steps'

describe('steps', () => {
  it('describes each tool step in words and says what it still needs', () => {
    const say = (toolName: string, input: Record<string, unknown>) =>
      describeStep({ id: 's', tool: { toolName, input } })
    expect(say('filesystem', { op: 'read', path: 'a.txt' })).toEqual({ does: 'Read a.txt' })
    expect(say('filesystem', { op: 'write', path: '${pick.path}' }).does).toBe('Write path from pick')
    expect(say('terminal', { command: 'npm', args: ['test'] }).does).toBe('npm test')
    expect(say('http', { method: 'GET', url: 'https://api.test/x' }).does).toBe('Get api.test/x')
    expect(say('git', { op: 'commit' }).needs).toBe('Write the message')
    // Only an AI step, or an action with nothing left to fill in, starts ready.
    const waiting = stepActions.filter((a) => a.tool && describeStep({ id: a.id, tool: a.tool }).needs)
    expect(waiting.map((a) => a.id)).toEqual([
      'read-file', 'write-file', 'run-command', 'get-url', 'send-to-url', 'git-add', 'git-commit',
    ])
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
