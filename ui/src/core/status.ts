import type { NodeStatus, RunState } from './live'

export type SignalKey =
  | NodeStatus
  | RunState
  | 'ready'
  | 'empty'
  | 'watching'
  | 'connected'
  | 'disconnected'
  | 'model-backed'
  | 'escalated'
  | 'deterministic'
  | 'invalid-kind'

export interface Signal {
  label: string
  icon: string
  dotClass: string
  badgeClass: string
  borderClass: string
  barClass: string
  textClass: string
}

// Badges are sentence case on a neutral surface. Hue carries meaning only
// (running, succeeded, waiting for review, failed) and comes from the theme tokens,
// so light and dark stay in step.
const baseBadge =
  'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium'

type Tone = Pick<Signal, 'dotClass' | 'borderClass' | 'barClass' | 'textClass'>

const tones: Record<'neutral' | 'quiet' | 'info' | 'success' | 'warning' | 'danger', Tone> = {
  neutral: {
    dotClass: 'bg-neutral-300',
    borderClass: 'border-neutral-300',
    barClass: 'bg-neutral-300',
    textClass: 'text-neutral-700',
  },
  quiet: {
    dotClass: 'bg-neutral-400',
    borderClass: 'border-neutral-400',
    barClass: 'bg-neutral-400',
    textClass: 'text-neutral-600',
  },
  info: {
    dotClass: 'bg-[var(--color-info)]',
    borderClass: 'border-[var(--color-info)]',
    barClass: 'bg-[var(--color-info)]',
    textClass: 'text-[var(--color-info)]',
  },
  success: {
    dotClass: 'bg-[var(--color-success)]',
    borderClass: 'border-[var(--color-success)]',
    barClass: 'bg-[var(--color-success)]',
    textClass: 'text-[var(--color-success)]',
  },
  warning: {
    dotClass: 'bg-[var(--color-warning)]',
    borderClass: 'border-[var(--color-warning)]',
    barClass: 'bg-[var(--color-warning)]',
    textClass: 'text-[var(--color-warning)]',
  },
  danger: {
    dotClass: 'bg-[var(--color-danger)]',
    borderClass: 'border-[var(--color-danger)]',
    barClass: 'bg-[var(--color-danger)]',
    textClass: 'text-[var(--color-danger)]',
  },
}

function make(label: string, icon: string, tone: Tone): Signal {
  return {
    label,
    icon,
    ...tone,
    badgeClass: `${baseBadge} bg-neutral-100 ${tone.textClass}`,
  }
}

export const signals: Record<SignalKey, Signal> = {
  pending: make('pending', '○', tones.neutral),
  running: make('running', '●', tones.info),
  succeeded: make('succeeded', '✓', tones.success),
  // Reused output: no new work, so it stays neutral and apart from success.
  cached: make('cache hit', '◇', tones.quiet),
  failed: make('failed', '!', tones.danger),
  idle: make('idle', '○', tones.neutral),
  cancelled: make('cancelled', '–', tones.quiet),
  paused: make('waiting for review', '!', tones.warning),
  ready: make('ready', '→', tones.neutral),
  empty: make('empty', '○', tones.neutral),
  watching: make('watching', '●', tones.info),
  connected: make('connected', '✓', tones.success),
  disconnected: make('disconnected', '○', tones.neutral),
  // The two step kinds differ by shape (outline vs fill), not by hue.
  'model-backed': {
    label: 'model',
    icon: '◆',
    dotClass: 'bg-[var(--color-text)]',
    borderClass: 'border-[var(--color-border-strong)]',
    barClass: 'bg-[var(--color-text-muted)]',
    textClass: 'text-neutral-900',
    badgeClass: `${baseBadge} border border-[var(--color-border-strong)] text-neutral-900`,
  },
  escalated: make('escalated', '↑', tones.warning),
  deterministic: make('deterministic', '⚙', tones.quiet),
  'invalid-kind': make('invalid', '!', tones.danger),
}

export function signal(key: SignalKey): Signal {
  return signals[key] ?? signals.pending
}
