import { create } from 'zustand'

/** Where a new step goes, and the button the list opens beside. */
export interface PickerPlace {
  after?: string
  before?: string
  anchor?: DOMRect
}

/** The one list of steps, opened from the canvas, a step or a connection. */
export const useStepPicker = create<{ place: PickerPlace | null }>(() => ({ place: null }))

export const openStepPicker = (place: PickerPlace) => useStepPicker.setState({ place })
export const closeStepPicker = () => useStepPicker.setState({ place: null })
