const done = 'M4 8.4l2.7 2.7L12 5.6'
const cross = 'M5 5l6 6M11 5l-6 6'
const limit = 'M8 4.2v4.4M8 11.4v.1'
const person =
  'M8 3a2.3 2.3 0 1 0 0 4.6A2.3 2.3 0 0 0 8 3zM3.7 13c.5-2.5 2.2-3.6 4.3-3.6s3.8 1.1 4.3 3.6'

const marks: Record<string, [tone: string, path: string]> = {
  succeeded: ['ok', done],
  completed: ['ok', done],
  cached: ['ok', done],
  failed: ['fail', cross],
  cancelled: ['none', 'M4 8h8'],
  paused: ['wait', person],
  running: ['run', 'M6.2 4.6 11.4 8l-5.2 3.4z'],
  changes: ['wait', 'M12.2 8A4.2 4.2 0 1 1 10.8 4.9M11 2.6v2.6H8.4'],
  'near-limit': ['wait', limit],
  'over-limit': ['fail', limit],
}

/** RunMark says how a run stands by shape first, then by color. The words
 *  beside it say it again, so it stays out of the accessible name. */
export function RunMark({ state }: { state: string }) {
  const [tone, path] = marks[state] ?? marks.cancelled
  return (
    <span className="notice-mark" data-tone={tone} aria-hidden="true">
      <svg viewBox="0 0 16 16">
        <path d={path} />
      </svg>
    </span>
  )
}
