import { Command } from 'cmdk'
import { useEffect, useRef, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'

import { workflowLabel } from '../core/labels'
import { useEscape, useReturnFocus } from '../core/keyboard'
import { closeStepPicker, useStepPicker, type PickerPlace } from '../core/stepPicker'
import { stepActions } from '../core/steps'
import { stepToFollow, useWorkspace } from '../store'
import { StepIcon } from './StepIcon'

const WIDTH = 360
const HEIGHT = 440
const groups = [...new Set(stepActions.map((a) => a.group))]

/** StepPicker is the one list of steps to add: every action by what it does,
 *  with search (REQ-UI-50). It opens beside the button that asked for it. */
export function StepPicker({ onAskAI }: { onAskAI?: () => void }) {
  const place = useStepPicker((s) => s.place)
  useEffect(() => closeStepPicker, [])
  return place && <OpenPicker place={place} onAskAI={onAskAI} />
}

function OpenPicker({ place, onAskAI }: { place: PickerPlace; onAskAI?: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  const after = useWorkspace(
    (s) => place.after ?? s.selectedNodeId ?? stepToFollow(s.nodes, s.edges),
  )
  useEscape(true, closeStepPicker)
  useReturnFocus(true)
  useEffect(() => {
    function outside(e: PointerEvent) {
      const target = e.target as Element
      if (!root.current?.contains(target) && !target.closest?.('[data-step-picker]'))
        closeStepPicker()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [])

  return createPortal(
    <div
      ref={root}
      className="step-picker"
      role="dialog"
      aria-label="Add a step"
      style={besideAnchor(place.anchor)}
    >
      <Command
        label="Steps"
        loop
        filter={matches}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          closeStepPicker()
        }}
      >
        <Command.Input autoFocus placeholder="What should happen next?" />
        {after && (
          <p className="step-picker-place">
            {place.before ? (
              <>
                Between <b>{workflowLabel(after)}</b> and{' '}
                <b>{workflowLabel(place.before)}</b>
              </>
            ) : (
              <>
                After <b>{workflowLabel(after)}</b>
              </>
            )}
          </p>
        )}
        <Command.List>
          <Command.Empty>No step matches.</Command.Empty>
          {groups.map((group) => (
            <Command.Group key={group} heading={group}>
              {stepActions
                .filter((action) => action.group === group)
                .map((action) => (
                  <Command.Item
                    key={action.id}
                    value={action.label}
                    keywords={[action.words, action.hint]}
                    onSelect={() => {
                      useWorkspace
                        .getState()
                        .addStep({ name: action.id, tool: action.tool }, place)
                      closeStepPicker()
                    }}
                  >
                    <StepIcon name={action.icon} />
                    <strong>{action.label}</strong>
                    <small>{action.hint}</small>
                  </Command.Item>
                ))}
            </Command.Group>
          ))}
          {onAskAI && (
            <Command.Group forceMount>
              <Command.Item
                forceMount
                value="Ask the AI assistant"
                onSelect={() => {
                  closeStepPicker()
                  onAskAI()
                }}
              >
                <strong>Not sure? Describe it to the AI assistant</strong>
              </Command.Item>
            </Command.Group>
          )}
        </Command.List>
      </Command>
    </div>,
    document.body,
  )
}

// Every word typed has to be in the step's name or its other words. A looser
// match lists steps that do something else.
function matches(name: string, search: string, keywords: string[] = []) {
  const text = [name, ...keywords].join(' ').toLowerCase()
  const words = search.toLowerCase().split(/\s+/)
  if (!words.every((word) => text.includes(word))) return 0
  return name.toLowerCase().includes(words[0]) ? 1 : 0.5
}

/** Beside a "+", or above the Add step button, always inside the window, also
 *  when the window changes size. */
function besideAnchor(anchor?: DOMRect): CSSProperties {
  const fit = (at: number, size: number, room: string) =>
    `clamp(12px, ${at}px, 100${room} - ${size + 12}px)`
  if (anchor) {
    const right = anchor.right + 12
    const left = right + WIDTH + 12 > innerWidth ? anchor.left - WIDTH - 12 : right
    return { left: fit(left, WIDTH, 'vw'), top: fit(anchor.top - 72, HEIGHT, 'dvh') }
  }
  const button = document.querySelector('.step-dock-toggle')?.getBoundingClientRect()
  if (!button) return { left: `calc(50vw - ${WIDTH / 2}px)`, top: fit(96, HEIGHT, 'dvh') }
  const bottom = innerHeight - button.top + 8
  return {
    left: fit(button.left + (button.width - WIDTH) / 2, WIDTH, 'vw'),
    bottom,
    maxHeight: `calc(100dvh - ${bottom + 12}px)`,
  }
}
