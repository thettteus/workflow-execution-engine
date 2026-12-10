// Trigger a browser download of text as a file. Used by the Export controls in
// the toolbar and the command palette so both write files the same way.
export function downloadText(text: string, fileName: string, type = 'text/plain') {
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.hidden = true
  document.body.append(a)
  try {
    a.click()
  } finally {
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
