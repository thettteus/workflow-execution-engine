function normalizeGitHubAuthHeader(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^(bearer|token)\s+/i.test(trimmed)) return trimmed
  return `Bearer ${trimmed}`
}

/** normalizeSecretValue is a typed key in the form the server keeps it. */
export function normalizeSecretValue(name: string, value: string) {
  if (name === 'GITHUB_AUTH_HEADER') return normalizeGitHubAuthHeader(value)
  return value.trim()
}
