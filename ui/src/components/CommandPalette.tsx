import { Command } from 'cmdk'

import { useReturnFocus } from '../core/keyboard'
import { stepActions, stepLook } from '../core/steps'
import { validateWorkflow } from '../core/validate'
import { downloadText } from '../download'
import { useLive } from '../liveStore'
import { arrangeSteps } from '../sessions'
import { useWorkspace } from '../store'
import { Icon } from './Dock'
import { StepIcon } from './StepIcon'

// CommandPalette is the ⌘K surface: keyboard-first access to the workflow
// actions (export, validate, add nodes). It reads and drives the same store the
// panels do — a command is just another way to invoke a store action.
export function CommandPalette({
  open,
  onOpenChange,
  onDraft,
  onOpenTemplates,
  onOpenSettings,
  onOpenHelp,
  onOpenWatches,
  onPrepareRun,
  onToggleTheme,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onDraft?: () => void
  onOpenTemplates: () => void
  onOpenSettings: () => void
  onOpenHelp: () => void
  onOpenWatches?: () => void
  onPrepareRun?: () => void
  onToggleTheme: () => void
}) {
  const meta = useWorkspace((s) => s.meta)
  const fileName = useWorkspace((s) => s.fileName)
  const exportText = useWorkspace((s) => s.exportText)
  const workflow = useWorkspace((s) => s.workflow)
  const addStep = useWorkspace((s) => s.addStep)
  const nodes = useWorkspace((s) => s.nodes)
  const selectNode = useWorkspace((s) => s.selectNode)
  const newDocument = useWorkspace((s) => s.newDocument)
  const runExecution = useLive((s) => s.run)
  const cancel = useLive((s) => s.cancel)
  const liveState = useLive((s) => (s.recorded ? 'idle' : s.live.state))

  const close = () => onOpenChange(false)

  useReturnFocus(open)

  function run(fn: () => void) {
    fn()
    close()
  }

  function exportAs(format: 'yaml' | 'json') {
    downloadText(
      exportText(format),
      `${meta.id}.${format === 'json' ? 'json' : 'yaml'}`,
    )
  }

  function validate() {
    const problems = validateWorkflow(workflow())
    useWorkspace.setState({
      error:
        problems.length === 0
          ? null
          : `${problems.length} problem(s): ${problems[0]}`,
    })
  }

  function runWorkflow() {
    if (onPrepareRun) {
      onPrepareRun()
      return
    }
    if (!fileName) {
      useWorkspace.setState({
        error: 'Import or create a workflow before running.',
      })
      return
    }
    if ((meta.inputs?.length ?? 0) > 0) {
      useWorkspace.setState({
        error: 'This workflow needs inputs; use the toolbar Run button.',
      })
      return
    }
    void runExecution(
      fileName,
      nodes.map((n) => n.id),
    )
  }

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Command palette"
      onClick={(e) => {
        // The dimmed area is part of the palette, so it closes itself.
        if (e.target === e.currentTarget) close()
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/20"
    >
      <div className="palette token-card">
        <Command.Input
          placeholder="Search actions and steps"
        />
        <Command.List>
          <Command.Empty>
            Nothing matches.
          </Command.Empty>

          <Command.Group
            heading="Workflow"
          >
            <Item icon="M5 3.5v9l7-4.5z" onSelect={() => run(runWorkflow)}>
              Run workflow
            </Item>
            {liveState === 'running' && (
              <Item
                icon="M4.5 4.5h7v7h-7z"
                onSelect={() => run(() => void cancel())}
              >
                Cancel run
              </Item>
            )}
            <Item icon="m3 8.5 3.2 3.2L13 5" onSelect={() => run(validate)}>
              Check workflow
            </Item>
            <Item
              icon="M8 2.5v7.5m-3-3 3 3 3-3M3 13h10"
              onSelect={() => run(() => exportAs('yaml'))}
            >
              Export as YAML
            </Item>
            <Item
              icon="M8 2.5v7.5m-3-3 3 3 3-3M3 13h10"
              onSelect={() => run(() => exportAs('json'))}
            >
              Export as JSON
            </Item>
            <Item icon="M2.5 3h4v4h-4zM9.5 9h4v4h-4zM4.5 7v4h5" onSelect={() => run(arrangeSteps)}>
              Arrange steps
            </Item>
          </Command.Group>

          <Command.Group
            heading="Workspace"
          >
            <Item icon="M3 8h10M8 3v10" onSelect={() => run(newDocument)}>
              New workflow
            </Item>
            {onDraft && (
              <Item icon="M7 1.5 8.6 6 13 7.5 8.6 9 7 13.5 5.4 9 1 7.5 5.4 6z" keys="Alt/Option + A" onSelect={() => run(onDraft)}>
                Ask the AI assistant
              </Item>
            )}
            <Item
              icon="M2.5 3h11v10h-11zM2.5 6.5h11M7 6.5V13"
              onSelect={() => run(onOpenTemplates)}
            >
              Open templates
            </Item>
            <Item
              icon="M2.5 5h6m3 0h2m-11 6h2m3 0h6M10 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM6 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"
              onSelect={() => run(onOpenSettings)}
            >
              Open settings
            </Item>
            {onOpenWatches && (
              <Item icon="M5 2.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM11 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM5 5.5v5M11 7c0 2-3.5 1.5-5.6 3.6" onSelect={() => run(onOpenWatches)}>
                Watch a GitHub branch
              </Item>
            )}
            <Item icon="M12.3 10.4A5.1 5.1 0 0 1 5.6 3.7a5.6 5.6 0 1 0 6.7 6.7Z" onSelect={() => run(onToggleTheme)}>
              Toggle theme
            </Item>
            <Item icon="M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM8 7.25v4M8 4.75h.01" keys="?" onSelect={() => run(onOpenHelp)}>
              Open help
            </Item>
          </Command.Group>

          <Command.Group
            heading="Add step"
          >
            {stepActions.map((action) => (
              <Item
                key={action.id}
                icon={<StepIcon name={action.icon} />}
                hint={action.hint}
                keywords={action.words}
                onSelect={() =>
                  run(() => addStep({ name: action.id, tool: action.tool }))
                }
              >
                {action.label}
              </Item>
            ))}
          </Command.Group>

          {nodes.length > 0 && (
            <Command.Group
              heading="Go to step"
            >
              {nodes.map((n) => (
                <Item
                  key={n.id}
                  icon={<StepIcon name={stepLook(n.data.node).icon} />}
                  onSelect={() => run(() => selectNode(n.id))}
                >
                  {n.id}
                </Item>
              ))}
            </Command.Group>
          )}
        </Command.List>
      </div>
    </Command.Dialog>
  )
}

function Item({
  children,
  onSelect,
  icon,
  hint,
  keys,
  keywords,
}: {
  children: React.ReactNode
  onSelect: () => void
  /** The path of an outlined icon, or an icon of its own. */
  icon: React.ReactNode
  hint?: string
  /** The shortcut that does the same. */
  keys?: string
  keywords?: string
}) {
  return (
    <Command.Item
      onSelect={onSelect}
      keywords={keywords ? [keywords] : undefined}
    >
      {typeof icon === 'string' ? (
        <span className="palette-icon">
          <Icon d={icon} />
        </span>
      ) : (
        icon
      )}
      <strong>{children}</strong>
      {hint && <small>{hint}</small>}
      {keys && <kbd>{keys}</kbd>}
    </Command.Item>
  )
}
