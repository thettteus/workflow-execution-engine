import { Icon } from './Icon'

/** OpenPage leads to the page a step made or read, and says where that is.
 *  Only what comes out of a run is a link; what goes into it is plain text. */
export function OpenPage({ href, on = 'bar' }: { href: string; on?: 'bar' | 'card' | 'small-card' }) {
  const label = `Open on ${new URL(href).hostname.replace(/^www\./, '')}`
  return (
    <a
      className={{ bar: 'btn open-page', card: 'open-page', 'small-card': 'icon-button' }[on]}
      href={href}
      target="_blank"
      rel="noreferrer"
      title={on === 'small-card' ? label : href}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
    >
      <Icon name="open" />
      {on !== 'small-card' && (
        <span>
          Open<span> {label.slice(5)}</span>
        </span>
      )}
    </a>
  )
}
