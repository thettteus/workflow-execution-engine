import type { RJSFSchema } from '@rjsf/utils'
import validator from '@rjsf/validator-ajv8'
import type { HunkData } from 'react-diff-view'
import { parseAllDocuments, stringify } from 'yaml'

import { worker as workerSchema } from '../schemas'
import type { Audit, ExecutionSummary } from './audit'
import { textHunks } from './lineDiff'
import type { Worker, Workflow } from './model'

/** What a run or a saved version is made of. */
export interface Definition {
  workflow?: Workflow
  workers: Worker[]
  inputs?: Record<string, string>
}

export interface FileChange {
  name: string
  type: 'add' | 'delete' | 'modify' | 'rename' | 'copy'
  hunks: HunkData[]
  /** Both whole texts, where they are known, for a person to change the new one. */
  before?: string
  after?: string
}

const yaml = (value: unknown) =>
  stringify(value, { lineWidth: 0, aliasDuplicateObjects: false }).trimEnd()

/** The definition as the files a developer keeps in a repository. */
function filesOf({ workflow, workers, inputs }: Definition) {
  const files = new Map<string, string>()
  if (workflow) files.set('workflow.yaml', yaml(workflow))
  for (const worker of workers) {
    // Two steps can use two versions of the same definition.
    const name = `${worker.id}.worker.yaml`
    const other = files.get(name)
    files.set(name, other ? `${other}\n---\n${yaml(worker)}` : yaml(worker))
  }
  if (inputs && Object.keys(inputs).length > 0)
    files.set('inputs.yaml', yaml(inputs))
  return files
}

/** What is different between two definitions, one file at a time. */
export function definitionChanges(
  before: Definition,
  after: Definition,
): FileChange[] {
  const old = filesOf(before)
  const now = filesOf(after)
  return [...new Set([...now.keys(), ...old.keys()])]
    .filter((name) => old.get(name) !== now.get(name))
    .map((name) => ({
      name,
      type: !old.has(name) ? 'add' : !now.has(name) ? 'delete' : 'modify',
      hunks: textHunks(old.get(name) ?? '', now.get(name) ?? ''),
      before: old.get(name),
      after: now.get(name),
    }))
}

/** The definition with one of its files as a person wrote it. It throws when
 *  the text is not that file any more, saying why. */
export function withFile<T extends Definition>(
  definition: T,
  name: string,
  text: string,
): T {
  const values = parseAllDocuments(text).map((doc) => {
    // The first line says what and where; the rest draws it.
    if (doc.errors[0]) throw new Error(doc.errors[0].message.split('\n')[0])
    return doc.toJS() as unknown
  })
  if (name === 'workflow.yaml' && definition.workflow) {
    const workflow = values[0] as Workflow
    keepsItsName(workflow, definition.workflow)
    if (
      !Array.isArray(workflow.edges) ||
      !Array.isArray(workflow.nodes) ||
      workflow.nodes.some((node) => typeof node?.id !== 'string')
    )
      throw new Error('Keep the lists of nodes and edges, and the id of every node.')
    return { ...definition, workflow }
  }
  const own = definition.workers.filter((w) => `${w.id}.worker.yaml` === name)
  const written = own.map((worker, i) => {
    keepsItsName(values[i] as Worker, worker)
    const [error] = validator.validateFormData(values[i], workerSchema as RJSFSchema).errors
    if (error) throw new Error(error.stack)
    return values[i] as Worker
  })
  return {
    ...definition,
    workers: definition.workers.map((w) =>
      own.includes(w) ? written[own.indexOf(w)] : w,
    ),
  }
}

function keepsItsName(
  value: { id: string; version: string } | null,
  { id, version }: { id: string; version: string },
) {
  if (value?.id !== id || value.version !== version)
    throw new Error(
      `Keep id: ${id} and version: ${version}. Saving gives a change its own version.`,
    )
}

export const definitionOfRun = (audit: Audit): Definition => ({
  workflow: audit.workflow,
  workers: Object.keys(audit.workers ?? {})
    .sort()
    .map((ref) => audit.workers![ref]),
  inputs: audit.inputs,
})

/** The latest run of the same workflow that worked before this one started. */
export function lastThatWorked(
  runs: ExecutionSummary[],
  id: string,
): ExecutionSummary | undefined {
  const run = runs.find((r) => r.id === id)
  const at = (r: ExecutionSummary) => Date.parse(r.startedAt ?? '')
  if (!run) return undefined
  return runs
    .filter(
      (r) =>
        r.state === 'succeeded' &&
        r.workflow === run.workflow &&
        r.workflowPath === run.workflowPath &&
        at(r) < at(run),
    )
    .sort((a, b) => at(b) - at(a))[0]
}
