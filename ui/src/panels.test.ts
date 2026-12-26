import { describe, expect, it } from 'vitest'

import { fitsBeside, inFront, raise, usePanels, type Panel } from './panels'

const open = (...panels: Panel[]) => ({
  review: panels.includes('review'),
  details: panels.includes('details'),
  assistant: panels.includes('assistant'),
})

describe('panels (REQ-UI-64)', () => {
  it('shows the one opened last, and the one behind it when that closes', () => {
    raise('details')
    raise('review')
    const { front } = usePanels.getState()
    expect(front.slice(0, 2)).toEqual(['review', 'details'])
    expect(inFront(front, open('review', 'details'), () => true).side).toBe('review')
    expect(inFront(front, open('details'), () => true).side).toBe('details')
    expect(inFront(front, open(), () => true)).toEqual({ side: null, assistant: false })
  })

  it('puts the assistant beside another panel only where both and the canvas fit', () => {
    const both = open('details', 'assistant')
    const no = () => false
    expect(inFront(['details', 'assistant', 'review'], both, () => true)).toEqual({ side: 'details', assistant: true })
    expect(inFront(['details', 'assistant', 'review'], both, no)).toEqual({ side: 'details', assistant: false })
    expect(inFront(['assistant', 'details', 'review'], both, no)).toEqual({ side: null, assistant: true })
    // Alone it needs no room.
    expect(inFront(['details', 'assistant', 'review'], open('assistant'), no)).toEqual({ side: null, assistant: true })

    expect(fitsBeside(1440, 376)).toBe(true)
    expect(fitsBeside(1280, 376)).toBe(false)
    expect(fitsBeside(800, 100)).toBe(false)
  })
})
