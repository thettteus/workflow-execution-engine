import { BaseEdge, EdgeLabelRenderer, type EdgeProps } from '@xyflow/react'
import { useState } from 'react'

import { openStepPicker } from '../core/stepPicker'
import { conditionLabel } from '../core/labels'
import type { CanvasEdge } from '../core/graph'

/** StepEdge is a connection drawn around the cards. It says its condition, shows
 *  whether the run on screen followed it, and has a "+" that puts a step there. */
export function StepEdge({ source, target, markerEnd, data }: EdgeProps<CanvasEdge>) {
  const [over, setOver] = useState(false)
  if (!data?.route) return null
  const [x, y] = data.route.label
  const hover = { onPointerEnter: () => setOver(true), onPointerLeave: () => setOver(false) }
  return (
    <>
      <g className="step-edge" data-run={data.run} data-quiet={data.quiet} data-focus={data.focus} data-mark={data.mark} {...hover}>
        <BaseEdge path={data.route.path} markerEnd={markerEnd} />
      </g>
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan step-edge-label"
          data-run={data.run}
          data-quiet={data.quiet}
          data-focus={data.focus}
          style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          {...hover}
        >
          {data.condition && (
            <span className="step-edge-condition" title={conditionLabel(data.condition)}>
              {conditionLabel(data.condition)}
            </span>
          )}
          {!data.still && <button
            type="button"
            className="step-add"
            data-on="edge"
            data-over={over}
            data-step-picker
            aria-label={`Add a step between ${source} and ${target}`}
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
          </button>}
        </div>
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
