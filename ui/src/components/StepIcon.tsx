import type { StepIconName } from '../core/steps'

const paths: Record<Exclude<StepIconName, 'ai'>, string> = {
  files: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3',
  terminal: 'M2.5 3h11v10h-11zM5 6.5 7 8 5 9.5M8.5 10h2.5',
  http: 'M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM2.5 8h11M8 2.25c3.2 3.6 3.2 7.9 0 11.5M8 2.25c-3.2 3.6-3.2 7.9 0 11.5',
  git: 'M5 2.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM11 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM5 5.5v5M11 7c0 2-3.5 1.5-5.6 3.6',
  tool: 'M2.5 5h6m3 0h2m-11 6h2m3 0h6M10 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM6 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
}

/** StepIcon marks a step's kind by shape, not color: an AI step is a
 *  filled circle, a tool step an outlined square. */
export function StepIcon({ name }: { name: StepIconName }) {
  return (
    <span className="step-icon" data-step={name === 'ai' ? 'ai' : 'tool'} aria-hidden="true">
      <svg viewBox="0 0 16 16">
        {name === 'ai' ? (
          <path
            fill="currentColor"
            d="M7 1.5 8.6 6 13 7.5 8.6 9 7 13.5 5.4 9 1 7.5 5.4 6zM13 10.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"
          />
        ) : (
          <path
            d={paths[name]}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    </span>
  )
}
