import type { StepIconName } from '../core/steps'

const paths: Record<Exclude<StepIconName, 'ai'>, string> = {
  files: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3',
  terminal: 'M2.5 3h11v10h-11zM5 6.5 7 8 5 9.5M8.5 10h2.5',
  http: 'M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM2.5 8h11M8 2.25c3.2 3.6 3.2 7.9 0 11.5M8 2.25c-3.2 3.6-3.2 7.9 0 11.5',
  git: 'M5 2.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM11 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM5 5.5v5M11 7c0 2-3.5 1.5-5.6 3.6',
  tool: 'M2.5 5h6m3 0h2m-11 6h2m3 0h6M10 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM6 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  person: 'M8 2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM3 13.5c.5-2.8 2.5-4 5-4s4.5 1.2 5 4',
  bell: 'M4 11.5V7a4 4 0 0 1 8 0v4.5l1 .8H3zM6.7 14h2.6',
  limit: 'M2.7 11.5a6 6 0 1 1 10.6 0M8 9.5l2.5-3.5',
  app: 'M2.5 3.5h11v9h-11zM2.5 6.2h11',
  key: 'M10.5 2.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8.4 7.6l-5.9 5.9M4.6 11.4l1.8 1.8',
  code: 'M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4',
}

/** StepIcon marks a step's kind by shape first: an AI step is a circle, a tool
 *  step a square with a color for each tool. */
export function StepIcon({ name }: { name: StepIconName }) {
  return (
    <span
      className="step-icon"
      data-step={name === 'ai' ? 'ai' : 'tool'}
      data-tool={name === 'ai' ? undefined : name}
      aria-hidden="true"
    >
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
