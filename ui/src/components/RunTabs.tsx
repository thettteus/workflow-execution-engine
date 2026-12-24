import { workflowLabel } from '../core/labels'
import { signal } from '../core/status'
import { useLive } from '../liveStore'
import { TabItem } from './TabItem'

export function RunTabs({
  runShown,
  onOpenRun,
}: {
  runShown: boolean
  onOpenRun: () => void
}) {
  const tabs = useLive((s) => s.tabs)
  const activeTabId = useLive((s) => s.activeTabId)
  const switchTab = useLive((s) => s.switchTab)
  const closeTab = useLive((s) => s.closeTab)

  if (tabs.length === 0) return null

  return (
    <>
      {tabs.map((tab) => {
        const active = runShown && tab.id === activeTabId
        const state = tab.live.state
        const tabSignal = signal(tab.connected ? 'watching' : state)
        const name = workflowLabel(
          tab.live.workflow ||
            tab.audit?.workflow.id ||
            tab.id.replace(/-\d{8}T\d{6}-[^-]+$/, ''),
        )
        const time =
          tab.live.startedAt &&
          new Intl.DateTimeFormat(undefined, {
            hour: 'numeric',
            minute: '2-digit',
          }).format(tab.live.startedAt)
        return (
          <TabItem
            key={tab.id}
            active={active}
            maxWidthClassName="max-w-60"
            onSelect={() => {
              switchTab(tab.id)
              onOpenRun()
            }}
            selectTitle={`${name} · ${tabSignal.label} · ${tab.id}`}
            leading={
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${tabSignal.dotClass}`}
                aria-hidden="true"
              />
            }
            label={name}
            detail={time || undefined}
            onClose={() => closeTab(tab.id)}
            closeTitle="Close run tab"
            closeAriaLabel={`Close run ${tab.id}`}
          />
        )
      })}
    </>
  )
}
