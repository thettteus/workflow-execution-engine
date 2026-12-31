import type { WFEvent } from './live'

/** What the record of a run says about a search (REQ-TOOL-18): the models that
 *  it called, and what brought each passage that it gave. */
export interface SearchRecord {
  /** How many the folder has. */
  passages: number
  models?: {
    use: 'meaning' | 'order'
    model: string
    requests: number
    texts: number
    /** Passages that an earlier search had already sent. */
    saved?: number
    durationMs: number
  }[]
  given: {
    place: string
    under: string
    by: ('section' | 'words' | 'meaning')[]
    score?: number
  }[] | null
}

/** searchOf returns the last search among the events of a step. */
export function searchOf(events: WFEvent[] | undefined, step: string): SearchRecord | undefined {
  const result = events?.findLast((e) => e.nodeId === step && e.type === 'ToolResult')
  return (result?.payload?.record as { search?: SearchRecord } | undefined)?.search
}
