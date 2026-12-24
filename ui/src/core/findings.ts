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
