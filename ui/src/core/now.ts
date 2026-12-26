import { useEffect, useState } from 'react'

/** The time, moving while something runs, so what it says keeps growing
 *  between events. */
export function useNow(running: boolean, every: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(id)
  }, [running, every])
  return now
}
