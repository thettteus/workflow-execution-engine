/** budgetMessage says which limit the run crossed, by how much, and where to
 *  raise it, from the BudgetExceeded payload (core/engine budget status). */
export function budgetMessage(p: Record<string, unknown>): string {
  const n = (k: string) => (typeof p[k] === 'number' ? (p[k] as number) : 0)
  const fix =
    'Open Details → Budget to raise the limit, or try a smaller input.'
  switch (p.dimension) {
    case 'tokens':
      return `This run used ${n('spentTokens').toLocaleString('en-US')} tokens. Its budget allows ${n('maxTokens').toLocaleString('en-US')}. ${fix}`
    case 'cost':
      return `This run spent $${n('spentCostUsd').toFixed(4)}. Its budget allows $${n('maxCostUsd').toFixed(2)}. ${fix}`
    case 'duration':
      return `This run took ${Math.round(n('elapsedMs') / 1000)}s. Its budget allows ${Math.round(n('maxDurationMs') / 1000)}s. ${fix}`
    default:
      return `This run crossed its budget. ${fix}`
  }
}
