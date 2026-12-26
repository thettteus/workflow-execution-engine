import { signal } from '../core/status'
import { useLive } from '../liveStore'
import { closePage, showPage, useSessions } from '../sessions'
import { useWorkflowName } from '../store'
import { RunMark } from './RunMark'
import { TabItem } from './TabItem'

/** The runs opened on a page of their own. */
export function RunTabs() {
  const tabs = useLive((s) => s.tabs)
  const { page, pages } = useSessions()
  const nameOf = useWorkflowName()

  return (
    <>
      {pages.map((id) => {
        const tab = tabs.find((t) => t.id === id)
        if (!tab) return null
        const state = tab.live.state
        const tabSignal = signal(state)
        const name = nameOf(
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
            active={id === page}
            maxWidthClassName="max-w-60"
            onSelect={() => showPage(id)}
            selectTitle={`${name} · ${tabSignal.label} · ${tab.id}`}
            leading={<RunMark state={state} />}
            label={name}
            detail={time || undefined}
            onClose={() => closePage(id)}
            closeTitle="Close run tab"
            closeAriaLabel={`Close run ${tab.id}`}
          />
        )
      })}
    </>
  )
}
