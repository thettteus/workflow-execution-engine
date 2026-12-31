import type { Node } from './model'

/** The two uses of a small model in a search of documents (REQ-TOOL-12), as the
 *  fields of the step name them. */
export const searchUses = {
  embedding: {
    label: 'Search by meaning',
    help: 'Finds text that says the same in other words.',
    off: 'Words only',
    offHelp: 'The search calls no model.',
    list: 'embeddings',
    input: 'Model that finds text that says the same in other words',
  },
  reranker: {
    label: 'Best passages first',
    help: 'Reads what the search found and puts the best first.',
    off: 'Off',
    offHelp: 'The search keeps its own order.',
    list: 'rerankers',
    input: 'Model that reads what was found and puts the best first',
  },
} as const

export type SearchUse = keyof typeof searchUses

export interface SearchModel {
  use: SearchUse
  /** The input of the workflow that asks for it before each run. */
  input?: string
  /** The model that the step names. */
  model?: string
  steps: string[]
}

export const inputRef = (name: string) => `\${input:${name}}`
const inputNamed = /^\$\{input:([^}]+)\}$/

/** searchModelsOf lists the models that the searches of a workflow call, each
 *  chosen in Run or named in the step. */
export function searchModelsOf(nodes: Node[]): SearchModel[] {
  const found = new Map<string, SearchModel>()
  for (const use of Object.keys(searchUses) as SearchUse[])
    for (const { id, tool } of nodes) {
      const value = tool?.toolName === 'filesystem' && tool.input?.op === 'search' && tool.input[use]
      if (typeof value !== 'string' || !value) continue
      const input = inputNamed.exec(value)?.[1]
      const known = found.get(`${use} ${value}`)
      if (known) known.steps.push(id)
      else found.set(`${use} ${value}`, { use, ...(input ? { input } : { model: value }), steps: [id] })
    }
  return [...found.values()]
}
