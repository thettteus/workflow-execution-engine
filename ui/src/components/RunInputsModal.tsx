import { useId, useState } from 'react'

import type { InputDecl } from '../core/model'
import { WorkspaceDialog } from './WorkspaceDialog'

// RunInputsModal collects values for a Workflow's declared Inputs (REQ-INPUT-01)
// before a run starts — the interface-side half of "pick which repo/PR to run
// against" without a workflow-level "inputs" concept existing before this
// milestone. Same overlay shell as TemplateGallery/CommandPalette: a transient
// picker, not a panel someone lives in. Toolbar only renders this when the
// loaded workflow has at least one declared input; a workflow with none skips
// straight to Run, unchanged.
export function RunInputsModal({
  inputs,
  onCancel,
  onSubmit,
}: {
  inputs: InputDecl[]
  onCancel: () => void
  onSubmit: (values: Record<string, string>) => void
}) {
  const formId = useId()
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(inputs.map((d) => [d.name, d.default ?? ''])),
  )

  const missing = inputs.filter((d) => d.required && !values[d.name]?.trim())
  const canRun = missing.length === 0

  return (
    <WorkspaceDialog
      title="Run inputs"
      description="Choose the data this execution will use."
      onClose={onCancel}
      compact
    >
      <form
        id={formId}
        className="dialog-content run-inputs"
        onSubmit={(event) => {
          event.preventDefault()
          if (canRun) onSubmit(values)
        }}
      >
        {inputs.map((d, index) => {
          const fieldId = `${formId}-${index}`
          return (
            <div key={d.name}>
              <div className="mb-1 flex items-baseline gap-1.5">
                <label htmlFor={fieldId} className="font-medium">
                  {d.name}
                </label>
                <span className="token-muted text-xs">
                  {d.required ? 'Required' : 'Optional'}
                </span>
              </div>
              {d.description && (
                <p id={`${fieldId}-hint`} className="mb-2 token-muted text-xs">
                  {d.description}
                </p>
              )}
              <input
                id={fieldId}
                type="text"
                required={d.required}
                aria-describedby={d.description ? `${fieldId}-hint` : undefined}
                value={values[d.name] ?? ''}
                onChange={(e) =>
                  setValues((v) => ({ ...v, [d.name]: e.target.value }))
                }
                placeholder={d.default}
                className="workspace-input"
              />
            </div>
          )
        })}
      </form>
      <div className="dialog-footer">
        <p className="token-muted text-xs">
          {canRun
            ? 'Follow the run in Timeline.'
            : 'Fill in all required fields to run.'}
        </p>
        <button
          type="submit"
          form={formId}
          className="btn btn-primary"
          disabled={!canRun}
        >
          Run
        </button>
      </div>
    </WorkspaceDialog>
  )
}
