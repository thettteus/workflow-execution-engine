import { useWorkspace } from '../store'
import { Menu } from './Menu'

// StepMenu holds a step's less frequent actions, on the step itself and in its
// settings header (REQ-UI-37).
export function StepMenu({ stepId }: { stepId: string }) {
  return (
    <Menu
      label={`Actions for step ${stepId}`}
      items={[
        {
          label: 'Delete step',
          icon: 'trash',
          danger: true,
          onSelect: () => useWorkspace.getState().removeNodes([stepId]),
        },
      ]}
    />
  )
}
