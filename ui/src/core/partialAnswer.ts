// What a half-written answer already says. The model writes one JSON object, so
// the text so far has a reply at its start and an open part at its end: enough
// to show what it is saying and which part it is on, with nothing guessed.

export interface PartialAnswer {
  /** The sentence for the person, as far as it got. */
  reply: string
  /** The part being written: a list or a setting of the answer. */
  part?: string
  /** The step or the AI step definition being written, once it is named. */
  id?: string
  /** The field of it being written, such as "successCriteria". */
  field?: string
}

interface Open {
  list: boolean
  key?: string
  id?: string
}

/** words reads a string that may stop in the middle, even inside an escape. */
function words(raw: string) {
  for (const text of [raw, raw.replace(/\\(u[\da-f]{0,3})?$/i, '')])
    try {
      return JSON.parse(`"${text}"`) as string
    } catch {
      // Cut again, or not JSON at all.
    }
  return ''
}

export function readPartial(text: string): PartialAnswer {
  const open: Open[] = []
  let reply = ''
  let naming = false // the next string is a key
  for (let i = text.indexOf('{'); i >= 0 && i < text.length; i++) {
    const top = open.at(-1)
    switch (text[i]) {
      case '{':
      case '[':
        open.push({ list: text[i] === '[' })
        naming = text[i] === '{'
        break
      case '}':
      case ']':
        open.pop()
        naming = false
        break
      case ',':
        naming = top !== undefined && !top.list
        break
      case '"': {
        let end = i + 1
        while (end < text.length && text[end] !== '"')
          end += text[end] === '\\' ? 2 : 1
        const raw = text.slice(i + 1, end)
        const whole = end < text.length
        if (top && naming) {
          if (whole) top.key = raw
          naming = !whole
        } else if (top?.key === 'reply' && open.length === 1) {
          reply = words(raw)
        } else if (top?.key === 'id' && whole) {
          top.id = words(raw)
        }
        i = end
      }
    }
  }
  // { workers: [ { id, field } ] } or { workflow: { nodes: [ { id, field } ] } }
  const at = open[0]?.key === 'workflow' && open.length > 1 ? 1 : 0
  const item = open[at + 2]
  return { reply, part: open[at]?.key, id: item?.id, field: item?.key }
}
