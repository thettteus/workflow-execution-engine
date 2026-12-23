import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react'
import { useState } from 'react'

import { openStepPicker } from '../core/stepPicker'
import type { CanvasEdge } from '../core/graph'

/** StepEdge is a connection with a "+" in its middle that puts a step there. */
export function StepEdge({ source, target, markerEnd, style, ...ends }: EdgeProps<CanvasEdge>) {
  const [over, setOver] = useState(false)
  const [path, x, y] = getBezierPath(ends)
  const hover = { onPointerEnter: () => setOver(true), onPointerLeave: () => setOver(false) }
  return (
    <>
      <g {...hover}>
        <BaseEdge path={path} markerEnd={markerEnd} style={style} />
      </g>
      <EdgeLabelRenderer>
        <button
          type="button"
          className="nodrag nopan step-add"
          data-on="edge"
          data-over={over}
          data-step-picker
          aria-label={`Add a step between ${source} and ${target}`}
          style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          {...hover}
          onClick={(e) => {
            e.stopPropagation()
            openStepPicker({
              after: source,
              before: target,
              anchor: e.currentTarget.getBoundingClientRect(),
            })
          }}
        >
          <PlusIcon />
        </button>
      </EdgeLabelRenderer>
    </>
  )
}

export function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
