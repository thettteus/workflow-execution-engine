// Says in the title of the browser tab that the assistant ended, while the person
// looks at another tab.

import { useAssistant, workingTurn, type Turn } from './assistantStore'

const TITLE = 'WEE'

function word({ state, result }: Turn) {
  if (state === 'failed') return 'AI stopped'
  if (state !== 'done') return undefined
  if (result?.ask) return 'AI has a question'
  return result?.draft && !result.unchanged ? 'AI draft ready' : 'AI answered'
}

export function connectNotice() {
  const seen = () => {
    if (!document.hidden) document.title = TITLE
  }
  const stop = useAssistant.subscribe((now, before) => {
    if (!document.hidden || now.conversations === before.conversations) return
    for (const c of before.conversations) {
      const was = workingTurn(c)
      if (!was) continue
      const own = now.conversations.find((o) => o.id === c.id)
      const turn = own?.turns.find((t) => t.id === was.id)
      const said = turn && turn.state !== 'working' && word(turn)
      if (said) document.title = `${said} · ${TITLE}`
    }
  })
  document.addEventListener('visibilitychange', seen)
  return () => {
    stop()
    document.removeEventListener('visibilitychange', seen)
  }
}
