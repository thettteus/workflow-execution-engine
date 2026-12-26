import DOMPurify from 'dompurify'
import { marked } from 'marked'

// What loads by itself: a model may have written the text, and an image in it
// would call its address before anyone approved anything.
const FORBID_TAGS = ['img', 'picture', 'source', 'video', 'audio', 'svg', 'style', 'form']

/** Markdown as a person reads it, with nothing in it that runs or loads. */
export function Markdown({ text }: { text: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { async: false }), {
    FORBID_TAGS,
    FORBID_ATTR: ['style'],
  })
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
}
