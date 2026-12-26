// The change a paused run waits on, and what a person writes about it. The
// words are kept while they look at other steps, and the findings of a
// reviewing step add to them.

import { useEffect, useMemo, useState } from 'react'

import { decisionHistory, pendingApproval, type PendingApproval } from './core/approvals'
import { onScreen } from './core/transition'
import { useKept, useKeptValues } from './kept'
import { fetchApprovals, type ApprovalInfo } from './liveClient'
import { useLive } from './liveStore'
import { raise } from './panels'

/** The checkpoint that the run on screen waits at. */
export function usePending() {
  const events = useLive((s) => s.live.events)
  const over = useLive(
    (s) => s.live.state === 'cancelled' || s.live.state === 'succeeded',
  )
  return useMemo(() => (over ? null : pendingApproval(events)), [events, over])
}

/** The last answer to a checkpoint, once there is one. */
export function useAnswer(checkpoint: string | undefined) {
  const events = useLive((s) => s.live.events)
  return useMemo(() => {
    const last =
      checkpoint &&
      decisionHistory(events).findLast((entry) => entry.checkpointId === checkpoint)
    return last && last.kind !== 'requested' ? last : undefined
  }, [events, checkpoint])
}

/** The checkpoint of the run on screen, or the one given, and what the server
 *  says a person can do there. */
export function useApproval(of?: PendingApproval) {
  const execId = useLive(
    (s) => s.live.executionId || s.audit?.executionId || null,
  )
  const serverUrl = useLive((s) => s.serverUrl)
  const waits = usePending()
  const pending = of ?? waits
  const pendingId = pending?.id
  const [info, setInfo] = useState<ApprovalInfo | null>(null)
  const [unavailableFor, setUnavailableFor] = useState<string | null>(null)
  const [request, setRequest] = useState(0)

  useEffect(() => {
    if (!execId || !pendingId) return
    let cancelled = false
    fetchApprovals(serverUrl, execId)
      .then((list) => {
        if (cancelled) return
        setInfo(list.find((a) => a.checkpointId === pendingId) ?? null)
        setUnavailableFor(null)
      })
      .catch(() => {
        if (cancelled) return
        setInfo(null)
        setUnavailableFor(pendingId)
      })
    return () => {
      cancelled = true
    }
  }, [serverUrl, execId, pendingId, request])

  return {
    pending,
    info: info && info.checkpointId === pendingId ? info : null,
    unavailable: pendingId !== undefined && unavailableFor === pendingId,
    retry: () => {
      setUnavailableFor(null)
      setRequest((value) => value + 1)
    },
  }
}

export type ReviewForm = 'decide' | 'changes' | 'reject'

/** What the review of one checkpoint shows, and what was written in it. */
export function useReviewForm(checkpoint: string | undefined) {
  const [form, setForm] = useKept<ReviewForm>(`review ${checkpoint}`, 'decide')
  const [changes, setChanges] = useKept(`review changes ${checkpoint}`, '')
  return { form, setForm, changes, setChanges }
}

const aside = (checkpoint: string | undefined) => `review aside ${checkpoint}`

/** Whether the person put this review aside, to decide later. */
export const useAside = (checkpoint: string | undefined) =>
  useKept(aside(checkpoint), false)

/** Shows the review of the run on screen, before what stands there, and takes
 *  the person to it. */
export function showReview() {
  const id = pendingApproval(useLive.getState().live.events)?.id
  if (!id) return
  useKeptValues.setState({ [aside(id)]: false })
  raise('review')
  void onScreen().then(() => {
    const panel = document.querySelector<HTMLElement>('.review-panel')
    ;(panel?.querySelector('textarea') ?? panel)?.focus()
  })
}
