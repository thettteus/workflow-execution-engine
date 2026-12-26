import { Fragment } from 'react'

/** Breakable is a text whose lines break at the parts of an address or a path,
 *  so that a number at its end stays whole. */
export function Breakable({ text }: { text: string }) {
  return text.split(/(?<=\/)/).map((part, i) => (
    <Fragment key={i}>
      {part}
      <wbr />
    </Fragment>
  ))
}
