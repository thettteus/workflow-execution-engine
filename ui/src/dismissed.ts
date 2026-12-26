import { create } from 'zustand'

const KEY = 'wee.dismissed'
const MAX_OUTPUTS = 200

function stored(): Record<string, number[]> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    return {}
  }
}

const none: number[] = []

/** The findings a person said are not a problem, by the hash of the output
 *  they are in and their place in it. The recorded output never changes, and a
 *  run that reuses it starts with the same ones dismissed.
 *  shortcut: they stay in this browser; record them on the server when more
 *  than one person reviews the same runs. */
const useDismissedFindings = create(stored)

export const useDismissed = (output: string | undefined) =>
  useDismissedFindings((s) => (output && s[output]) || none)

export function dismiss(output: string, finding: number, on: boolean) {
  const { [output]: before = none, ...others } = useDismissedFindings.getState()
  const now = before.filter((i) => i !== finding)
  if (on) now.push(finding)
  const next = Object.fromEntries([
    ...Object.entries(others).slice(1 - MAX_OUTPUTS),
    ...(now.length > 0 ? [[output, now] as const] : []),
  ])
  useDismissedFindings.setState(next, true)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // They last until the page closes.
  }
}

/** How many findings are left, for a card or a heading. */
export function useOpenFindings(output: string | undefined, total: number) {
  const dismissed = useDismissed(output).length
  return [
    `${total - dismissed} ${total - dismissed === 1 ? 'finding' : 'findings'}`,
    dismissed > 0 && `${dismissed} dismissed`,
  ]
    .filter(Boolean)
    .join(' · ')
}
