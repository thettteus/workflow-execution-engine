export function workflowLabel(id: string): string {
  return id
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w+/g, (word) =>
      /^(pr|ai|sdk|cli|api)$/i.test(word)
        ? word.toUpperCase()
        : word[0].toUpperCase() + word.slice(1),
    )
}

/** documentName is the name shown for an open workflow: the one a person gave
 *  it, or its ID in plain words. */
export function documentName(customLabel: string | undefined, id: string) {
  return customLabel && customLabel !== id ? customLabel : workflowLabel(id)
}

export function inputLabel(name: string): string {
  return workflowLabel(name.replace(/([a-z0-9])([A-Z])/g, '$1 $2')).replace(
    /\burl\b/gi,
    'URL',
  )
}
