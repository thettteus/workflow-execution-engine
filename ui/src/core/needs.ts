import type { ModelRef, Node, Worker } from './model'
import { nodeKind } from './model'
import { hostAllowed, hostsOf } from './steps'

/** Something outside the workflow that its steps use. `steps` are the ones that
 *  cannot run without it, `optional` the ones that can. */
export interface Need {
  kind: 'model' | 'key' | 'connection' | 'site' | 'command' | 'folder'
  /** A provider, a variable, a connection, a host or a command. */
  name: string
  steps: string[]
  optional: string[]
  /** The models of a provider, then the ones that only take over. */
  models: string[]
  fallbacks: string[]
  /** Steps that send data to a site. */
  sends: string[]
  allowed?: boolean
}

const kinds: Need['kind'][] = ['model', 'key', 'connection', 'site', 'command', 'folder']
const outside = /^\$\{(env|connection):([^}]+)\}$/

const add = (list: string[], item: string) => {
  if (!list.includes(item)) list.push(item)
}

/** needsOf reads from the steps what the workflow uses, before any run. */
export function needsOf(
  nodes: Node[],
  workerOf: (ref: string) => Worker | null | undefined,
  {
    model,
    access,
    inputs = {},
  }: {
    /** The model chosen for the run, in place of what the steps name. */
    model?: (ModelRef & { keepStepModels?: boolean }) | null
    access?: { commands: string[]; hosts: string[] }
    inputs?: Record<string, string>
  } = {},
): Need[] {
  const found = new Map<string, Need>()
  const need = (kind: Need['kind'], name: string) => {
    const key = `${kind} ${name}`
    const known = found.get(key) ?? {
      kind,
      name,
      steps: [],
      optional: [],
      models: [],
      fallbacks: [],
      sends: [],
    }
    found.set(key, known)
    return known
  }

  for (const node of nodes) {
    if (nodeKind(node) === 'worker') {
      const declared = workerOf(node.worker ?? '')?.model
      const own = declared?.model && (!model || model.keepStepModels)
      const tiers = own ? [declared, ...(declared.cascade ?? [])] : model ? [model] : []
      tiers.forEach((tier, i) => {
        if (!tier.provider || !tier.model) return
        const provider = need('model', tier.provider)
        add(provider.steps, node.id)
        add(i === 0 ? provider.models : provider.fallbacks, tier.model)
      })
      continue
    }
    const { toolName, input } = node.tool ?? { toolName: '', input: {} }
    for (const [, kind, rest] of referencesIn(input)) {
      if (kind === 'connection') {
        add(need('connection', rest.split('.')[0]).steps, node.id)
        continue
      }
      const [name, fallback] = rest.split(':-')
      const key = need('key', name)
      add(fallback === undefined ? key.steps : key.optional, node.id)
    }
    if (toolName === 'http')
      for (const host of hostsOf(input, inputs)) {
        const site = need('site', host)
        add(input.method === 'POST' ? site.sends : site.steps, node.id)
        if (access) site.allowed = hostAllowed(host, access.hosts)
      }
    if (toolName === 'terminal' && typeof input.command === 'string' && /^[^$\s]/.test(input.command)) {
      const command = need('command', input.command)
      add(command.steps, node.id)
      if (access) command.allowed = access.commands.includes(input.command)
    }
    if (['filesystem', 'git', 'terminal'].includes(toolName)) add(need('folder', '').steps, node.id)
  }
  return [...found.values()].sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind))
}

function referencesIn(value: unknown): RegExpExecArray[] {
  if (typeof value === 'string') {
    const match = outside.exec(value)
    return match ? [match] : []
  }
  return value && typeof value === 'object' ? Object.values(value).flatMap(referencesIn) : []
}
