const paths = {
  ai: 'M7 1.5 8.6 6 13 7.5 8.6 9 7 13.5 5.4 9 1 7.5 5.4 6z',
  check: 'm3 8.5 3.2 3.2L13 4.8',
  chevron: 'm6 3.5 4.5 4.5L6 12.5',
  close: 'M4 4l8 8M12 4l-8 8',
  code: 'M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3',
  download: 'M8 2.5v7.7M4.8 7 8 10.2 11.2 7M3 13.5h10',
  edit: 'M10.8 3 13 5.2 5.7 12.5l-2.9.7.7-2.9z',
  expand: 'M10 2.5h3.5V6m0-3.5-4 4M6 13.5H2.5V10m0 3.5 4-4',
  file: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3',
  fold: 'M4 2.5 8 6l4-3.5M4 13.5 8 10l4 3.5',
  folder: 'M2.5 3.5h4L8 5h5.5v7.5h-11z',
  history: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3.2l2.2 1.3',
  lock: 'M4 7h8v6.5H4zM5.8 7V5a2.2 2.2 0 0 1 4.4 0v2',
  note: 'M3 3h10v6.5L9.5 13H3zM9.5 13V9.5H13',
  open: 'M9.5 3H13v3.5M13 3 7.5 8.5M11.5 9.5V13H3V4.5h3.5',
  panel: 'M2.5 3h11v10h-11zM9.5 3v10',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  play: 'M5 3.2v9.6L12.5 8z',
  plus: 'M8 3.5v9M3.5 8h9',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.6M13 2.3v3h-3',
  resume: 'M3.5 3.5v9M6.5 3.5v9L13 8z',
  save: 'M3 3h7.8L13 5.2V13H3zM5.5 3v3.2h4.7V3M5.5 13V9.3h5V13',
  search: 'M7 2.8a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4zM10.2 10.2l3.3 3.3',
  settings:
    'M2.5 5h6m3 0h2m-11 6h2m3 0h6M10 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM6 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  stop: 'M4 4h8v8H4z',
  templates: 'M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z',
  terminal: 'M2.5 3h11v10h-11zM5 6.5 7 8 5 9.5M8.5 10h2.5',
  trash: 'M3 4.5h10M6.5 4.5v-2h3v2M4.4 4.5l.6 9h6l.6-9M7 7v4M9 7v4',
  undo: 'M5.5 3 3 5.5 5.5 8M3 5.5h6a3.7 3.7 0 0 1 0 7.5H5.5',
  unfold: 'M4 6l4-3.5L12 6M4 10l4 3.5 4-3.5',
  up: 'M8 13V3.5M3.8 7.5 8 3.3l4.2 4.2',
  down: 'M8 3v9.5M3.8 8.5 8 12.7l4.2-4.2',
  list: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01',
  view: 'M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8zM8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z',
}

export type IconName = keyof typeof paths

/** Icon marks what an action does. The text beside it, or the button's own
 *  label, is what names it. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
