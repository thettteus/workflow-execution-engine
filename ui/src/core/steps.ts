import { inputLabel, workflowLabel } from './labels'
import { nodeKind, type ContextPolicy, type Node as WFNode, type Worker } from './model'

// Everything the editor says about a step in plain words: what kinds there
// are, what each does, and what the next one can use from it.

export type StepIconName = 'ai' | 'files' | 'terminal' | 'http' | 'git' | 'tool'
  // Used by the docs and Settings only.
  | 'person' | 'limit' | 'bell' | 'app' | 'code' | 'key'

export interface StepAction {
  /** Also the name a new step starts with. */
  id: string
  label: string
  hint: string
  group: 'AI' | 'Files' | 'Commands and web' | 'Git'
  icon: StepIconName
  /** Other words a person may search for. */
  words: string
  /** Absent on an AI step. */
  tool?: { toolName: string; input: Record<string, unknown> }
}

const files = (op: string, path = '') => ({ toolName: 'filesystem', input: { op, path } })
const git = (op: string) => ({ toolName: 'git', input: { op } })

export const stepActions: StepAction[] = [
  {
    id: 'ai-step',
    label: 'AI step',
    hint: 'A model reads, decides or writes',
    group: 'AI',
    icon: 'ai',
    words: 'model prompt llm classify summarize review generate worker agent',
  },
  {
    id: 'read-file',
    label: 'Read a file',
    hint: 'Pass its text to the next step',
    group: 'Files',
    icon: 'files',
    words: 'open load input filesystem',
    tool: files('read'),
  },
  {
    id: 'search-documents',
    label: 'Search documents',
    hint: 'Find passages by words',
    group: 'Files',
    icon: 'files',
    words: 'find query text folder markdown filesystem',
    tool: files('search', '.'),
  },
  {
    id: 'list-contents',
    label: 'List pages and headings',
    hint: 'The contents of a folder of documents',
    group: 'Files',
    icon: 'files',
    words: 'table of contents outline sections markdown filesystem',
    tool: files('contents', '.'),
  },
  {
    id: 'write-file',
    label: 'Write a file',
    hint: 'Save text or a result',
    group: 'Files',
    icon: 'files',
    words: 'save create output filesystem',
    tool: files('write'),
  },
  {
    id: 'list-files',
    label: 'List a folder',
    hint: 'See what files are there',
    group: 'Files',
    icon: 'files',
    words: 'directory browse filesystem',
    tool: files('list', '.'),
  },
  {
    id: 'run-command',
    label: 'Run a command',
    hint: 'Tests, linters, scripts',
    group: 'Commands and web',
    icon: 'terminal',
    words: 'terminal shell bash test build npm go script',
    tool: { toolName: 'terminal', input: { command: '' } },
  },
  {
    id: 'get-url',
    label: 'Get from a URL',
    hint: 'Read a page or an API',
    group: 'Commands and web',
    icon: 'http',
    words: 'http request api fetch download rest',
    tool: { toolName: 'http', input: { method: 'GET', url: '' } },
  },
  {
    id: 'send-to-url',
    label: 'Send to a URL',
    hint: 'Post data to an API or webhook',
    group: 'Commands and web',
    icon: 'http',
    words: 'http request api post webhook notify slack rest',
    tool: { toolName: 'http', input: { method: 'POST', url: '' } },
  },
  {
    id: 'git-diff',
    label: 'Show changes',
    hint: 'The diff of the working folder',
    group: 'Git',
    icon: 'git',
    words: 'git diff review',
    tool: git('diff'),
  },
  {
    id: 'git-status',
    label: 'List changed files',
    hint: 'What git status reports',
    group: 'Git',
    icon: 'git',
    words: 'git status modified',
    tool: git('status'),
  },
  {
    id: 'git-branch',
    label: 'Create a branch',
    hint: 'And switch to it',
    group: 'Git',
    icon: 'git',
    words: 'git checkout',
    tool: git('branch'),
  },
  {
    id: 'git-add',
    label: 'Stage files',
    hint: 'Choose what a commit includes',
    group: 'Git',
    icon: 'git',
    words: 'git add',
    tool: git('add'),
  },
  {
    id: 'git-commit',
    label: 'Commit',
    hint: 'Save the staged files',
    group: 'Git',
    icon: 'git',
    words: 'git save',
    tool: git('commit'),
  },
]

const tools: Record<string, { label: string; icon: StepIconName; outputs: string[] }> = {
  filesystem: { label: 'Files', icon: 'files', outputs: ['content'] },
  terminal: { label: 'Terminal', icon: 'terminal', outputs: ['stdout', 'passed', 'exitCode', 'stderr'] },
  http: { label: 'Web request', icon: 'http', outputs: ['body', 'status', 'bodyJson'] },
  git: { label: 'Git', icon: 'git', outputs: ['output'] },
}

export const toolIcon = (name: string): StepIconName => tools[name]?.icon ?? 'tool'

/** stepLook is how a step is drawn and named wherever it appears. */
export function stepLook(node: WFNode): {
  kind: 'ai' | 'tool' | 'invalid'
  icon: StepIconName
  label: string
} {
  const kind = nodeKind(node)
  if (kind === 'worker') return { kind: 'ai', icon: 'ai', label: 'AI step' }
  if (kind === 'invalid') return { kind, icon: 'tool', label: 'Invalid step' }
  const tool = tools[node.tool!.toolName]
  return {
    kind: 'tool',
    icon: toolIcon(node.tool!.toolName),
    label: tool?.label ?? node.tool!.toolName,
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

const reference = /^\$\{(.+)\}$/

/** readReference explains a whole-value ${...} reference, or returns null for
 *  plain text. */
export function readReference(value: string): string | null {
  const inner = reference.exec(value.trim())?.[1]
  if (!inner) return null
  if (inner.startsWith('input:')) return `run input ${inner.slice(6)}`
  if (inner.startsWith('env:'))
    return `environment variable ${inner.slice(4).split(':-')[0]}`
  if (inner.startsWith('connection:')) return `connection ${inner.slice(11)}`
  const [step, ...path] = inner.split('.')
  const name = workflowLabel(step)
  return path.length > 0 ? `${path.join('.')} from ${name}` : `result of ${name}`
}

/** givenValue is what a ${input:...} reference holds, once it is known. */
export function givenValue(value: string, inputs: Record<string, string>): string | undefined {
  const inner = reference.exec(value.trim())?.[1]
  return inner?.startsWith('input:') ? inputs[inner.slice(6)] || undefined : undefined
}

export interface StepSummary {
  /** What a tool step does, in the words of the step picker. */
  action: string
  /** What it does it to. */
  target: string
  /** The target is a path, an address, a command or a name, to read letter by letter. */
  exact?: boolean
  /** What is missing for it to run. */
  needs?: string
}

const workspaceFolder = 'The workspace folder'

/** describeStep says what a tool step does and to what, and what it still
 *  needs. A run input is shown by its value when that is in `inputs`. */
export function describeStep(node: WFNode, inputs: Record<string, string> = {}): StepSummary {
  if (!node.tool)
    return { action: stepLook(node).label, target: '', needs: node.worker ? undefined : 'Choose what it does' }
  const { toolName, input } = node.tool
  const op = text(input.op) || (toolName === 'filesystem' ? 'list' : 'status')
  const method = text(input.method) || 'GET'
  const known = stepActions.find(
    ({ tool }) =>
      tool?.toolName === toolName &&
      (toolName === 'http' ? tool.input.method === method : tool.input.op === undefined || tool.input.op === op),
  )
  const about = (value: unknown, needs?: string): StepSummary => {
    const typed = text(value)
    const given = givenValue(typed, inputs)
    const named = given === undefined ? readReference(typed) : null
    return {
      action: known?.label ?? toolName,
      target: named ? named[0].toUpperCase() + named.slice(1) : (given ?? typed).replace(/^https?:\/\//, ''),
      exact: named === null,
      needs: typed ? undefined : needs,
    }
  }
  const folder = { ...about(''), target: workspaceFolder, exact: false }
  switch (toolName) {
    case 'filesystem':
      if (op === 'search' && ![input.query].flat().some(text)) return { ...folder, needs: 'Type the words to find' }
      if (op === 'list' || op === 'contents' || op === 'search') return ['', '.'].includes(text(input.path)) ? folder : about(input.path)
      return about(input.path, 'Choose the file')
    case 'terminal':
      return about(input.command && joinCommand(text(input.command), input.args), 'Type the command')
    case 'http':
      return about(input.url, 'Type the URL')
    case 'git':
      switch (op) {
        case 'add':
          return about(Array.isArray(input.paths) ? input.paths.join(', ') : '', 'Choose the files')
        case 'commit':
          return { ...about(input.message, 'Write the message'), exact: false }
        case 'branch':
          return text(input.name) ? about(input.name) : { ...folder, action: 'List branches' }
        default:
          return folder
      }
    default:
      return { ...about(''), exact: false }
  }
}

/** Whether the engine stops before this step and asks a person: it writes a file,
 *  runs a command, changes the repository or sends something out (REQ-TOOL-05). */
export function asksFirst({ tool }: WFNode): boolean {
  if (!tool) return false
  const { toolName, input } = tool
  switch (toolName) {
    case 'terminal':
      return true
    case 'filesystem':
      return input.op === 'write'
    case 'git':
      return ['add', 'commit'].includes(text(input.op)) || (input.op === 'branch' && text(input.name) !== '')
    case 'http':
      return text(input.method) !== 'GET'
    default:
      return false
  }
}

/** splitCommand turns a typed command line into the program and its arguments.
 *  Quotes group words; there is no shell behind it. */
export function splitCommand(line: string): { command: string; args: string[] } {
  const words = [...line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map(
    ([, double, single, bare]) => double?.replace(/\\(.)/g, '$1') ?? single ?? bare,
  )
  return { command: words[0] ?? '', args: words.slice(1) }
}

export function joinCommand(command: string, args: unknown): string {
  const words = [command, ...(Array.isArray(args) ? args.map(String) : [])]
  return words
    .filter((word, i) => i > 0 || word)
    .map((word) =>
      word === '' || /[\s"'\\]/.test(word) ? `"${word.replace(/["\\]/g, '\\$&')}"` : word,
    )
    .join(' ')
}

export interface ValueChoice {
  value: string
  label: string
  from: string
  /** The icon of the step it comes from. */
  icon?: StepIconName
  /** What a run input holds, empty while nobody gave it. */
  given?: string
}

/** outputsOf names what a finished step hands to the ones after it. */
export function outputsOf(node: WFNode, worker?: Worker | null): string[] {
  if (nodeKind(node) === 'worker') {
    const fields = worker?.contract.outputSchema.properties
    return fields && typeof fields === 'object' ? Object.keys(fields) : []
  }
  const { toolName, input } = node.tool ?? { toolName: '', input: {} }
  if (toolName === 'filesystem' && (input.op === 'contents' || input.op === 'search')) return ['content', 'matches']
  if (toolName === 'filesystem' && input.op !== 'read')
    return input.op === 'write' ? ['bytesWritten'] : ['entries']
  return tools[toolName]?.outputs ?? []
}

/** whatItReads names what an AI step is given: the inputs of the run it reads,
 *  and the results of the steps connected before it. */
export function whatItReads(policy: ContextPolicy | undefined, before: string[]) {
  const inputs = (policy?.params?.inputs ?? []).map(inputLabel)
  const results = resultsItReads(policy, before)
  if (inputs.length === 0) return results
  return /^Nothing/.test(results) ? inputs.join(', ') : [...inputs, results].join(', ')
}

function resultsItReads(policy: ContextPolicy | undefined, before: string[]) {
  if (policy?.mode === 'none') return 'Nothing'
  const chosen = policy?.params?.artifacts
  const steps =
    policy?.mode === 'artifacts'
      ? before.filter((id) => chosen?.includes(id))
      : before
  if (steps.length === 0)
    return before.length === 0 ? 'Nothing connected' : 'Nothing chosen'
  const names = steps.map(workflowLabel).join(', ')
  return policy?.mode === 'diff-only' ? `Code changes from ${names}` : names
}

/** stepId turns a typed name into an ID that ${step.field} can point to. */
export const stepId = (name: string) =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')

/** renameReferences keeps a workflow whole when a step gets a new name. */
export function renameReferences(node: WFNode, from: string, to: string): WFNode {
  const next = { ...node }
  if (node.tool)
    next.tool = {
      ...node.tool,
      input: renameIn(node.tool.input, from, to) as Record<string, unknown>,
    }
  const artifacts = node.contextPolicy?.params?.artifacts
  if (artifacts?.includes(from))
    next.contextPolicy = {
      ...node.contextPolicy!,
      params: { ...node.contextPolicy!.params, artifacts: artifacts.map((id) => (id === from ? to : id)) },
    }
  if (node.revise === from) next.revise = to
  if (node.onFailure?.fallbackNode === from)
    next.onFailure = { ...node.onFailure, fallbackNode: to }
  return next
}

function renameIn(value: unknown, from: string, to: string): unknown {
  if (typeof value === 'string') {
    const inner = reference.exec(value)?.[1]
    if (inner === from) return `\${${to}}`
    return inner?.startsWith(`${from}.`) ? `\${${to}${inner.slice(from.length)}}` : value
  }
  if (Array.isArray(value)) return value.map((item) => renameIn(item, from, to))
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, renameIn(item, from, to)]),
    )
  return value
}

/** notAllowed names the command or host a run would refuse, if it is one the
 *  form can see (REQ-UI-42). A referenced value is only known in the run. */
export function notAllowed(
  node: WFNode,
  access: { commands: string[]; hosts: string[] } | undefined,
): { list: 'terminal' | 'http'; name: string } | null {
  const input = node.tool?.input ?? {}
  if (!access) return null
  if (node.tool?.toolName === 'terminal') {
    const name = text(input.command)
    return !name || readReference(name) || access.commands.includes(name)
      ? null
      : { list: 'terminal', name }
  }
  if (node.tool?.toolName !== 'http') return null
  const hosts = hostsOf(input)
  if (hosts.some((host) => hostAllowed(host, access.hosts))) return null
  return hosts.length > 0 ? { list: 'http', name: hosts[0] } : null
}

/** The hosts a web request goes to. A rewritten address goes to the new one. */
export function hostsOf(
  input: Record<string, unknown>,
  inputs: Record<string, string> = {},
): string[] {
  const rules = (Array.isArray(input.urlRewrite) ? input.urlRewrite : []) as { replace?: unknown }[]
  const url = text(input.url)
  const addresses = rules.length > 0 ? rules.map((rule) => String(rule.replace)) : [givenValue(url, inputs) ?? url]
  return [...new Set(addresses.filter((it) => URL.canParse(it)).map((it) => new URL(it).hostname))].filter(Boolean)
}

/** The rule of core/tool/http: ".example.com" also allows its subdomains. */
export const hostAllowed = (name: string, hosts: string[]) =>
  hosts.some((entry) => {
    const host = entry.toLowerCase()
    return host.startsWith('.') ? name === host.slice(1) || name.endsWith(host) : name === host
  })
