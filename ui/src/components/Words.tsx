import { useEffect, useRef } from 'react'

/** The words a model writes, as they are. While they arrive it stays at the
 *  end, unless the person scrolled up to read. */
export function Words({ text, follow }: { text: string; follow: boolean }) {
  const box = useRef<HTMLPreElement>(null)
  const atEnd = useRef(true)
  useEffect(() => {
    if (follow && atEnd.current && box.current)
      box.current.scrollTop = box.current.scrollHeight
  }, [text, follow])
  return (
    <pre
      ref={box}
      tabIndex={0}
      onScroll={({ currentTarget: at }) => {
        atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 24
      }}
    >
      {text}
    </pre>
  )
}
