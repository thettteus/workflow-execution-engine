import type { ChangeData, FileData } from 'react-diff-view'

import { parsedJSON } from './artifactPresentation'
import { contentText, type Audit } from './audit'
import { diffIn } from './lineDiff'

// Lists in an AI step's answer, such as the issues of a review, grouped by the
// place they point at so two models can be compared place by place.

export type Finding = Record<string, unknown>

export interface Place {
  line?: number
  file?: string
  findings: unknown[]
}

/** One entry for each place, in the order given. An entry without a line stands
 *  alone, because nothing says it belongs with another. */
export function placesOf(items: unknown[]): Place[] {
  const places: Place[] = []
  for (const item of items) {
    const { line, file } = (item !== null && typeof item === 'object' ? item : {}) as Finding
    const at = {
      line: typeof line === 'number' ? line : undefined,
      file: typeof file === 'string' ? file : undefined,
    }
    const same =
      at.line !== undefined &&
      places.find((place) => place.line === at.line && place.file === at.file)
    if (same) same.findings.push(item)
    else places.push({ ...at, findings: [item] })
  }
  return places
}

const margin = 3

/** Whether two models point at the same code. They often count a line or two
 *  apart, and an answer may leave the file out. */
export function samePlace(a: Place, b: Place) {
  return (
    a.line !== undefined &&
    b.line !== undefined &&
    Math.abs(a.line - b.line) <= margin &&
    (a.file === undefined || b.file === undefined || a.file === b.file)
  )
}

/** The change a step read: the diff in the output of the closest step before
 *  it that has one. */
export function diffBefore({ workflow, nodes }: Audit, step: string) {
  const before = new Set([step])
  // What is added while it goes is visited too, the closest steps first.
  for (const id of before) {
    const record = id === step ? undefined : nodes?.[id]
    const found = record && diffIn(parsedJSON(record) ?? contentText(record))
    if (found) return found
    for (const { from, to } of workflow.edges ?? []) if (to === id) before.add(from)
  }
  return undefined
}

const AROUND = 2

/** The lines around the one a finding names, when only one place in the change
 *  has that line. A reviewer that leaves the file out can mean several. */
export function codeAt(
  files: FileData[],
  { line, file }: { line?: number; file?: string },
): { name: string; changes: ChangeData[] } | undefined {
  const places = files.flatMap(({ newPath, hunks }) =>
    file && !`/${newPath}`.endsWith(`/${file}`)
      ? []
      : hunks.flatMap(({ changes }) => {
          const at = changes.findIndex((c) => lineOf(c) === line)
          return at < 0
            ? []
            : [
                {
                  name: newPath,
                  changes: changes.slice(Math.max(at - AROUND, 0), at + AROUND + 1),
                },
              ]
        }),
  )
  return places.length === 1 ? places[0] : undefined
}

/** The number a line has after the change, if it is still there. */
export const lineOf = (c: ChangeData) =>
  c.type === 'normal'
    ? c.newLineNumber
    : c.type === 'insert'
      ? c.lineNumber
      : undefined
