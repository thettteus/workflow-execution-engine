export function workflowLabel(id: string): string {
  return id
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w+/g, (word) =>
      /^(pr|ai|sdk|cli|api)$/i.test(word)
        ? word.toUpperCase()
        : word[0].toUpperCase() + word.slice(1),
    )
}
