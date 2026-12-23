export type WorkspaceView =
  'orchestrator' | 'workflow' | 'evaluations' | 'datasets' | 'docs'

// The order is also the number of each view's shortcut.
export const views: { id: WorkspaceView; label: string; icon: string }[] = [
  {
    id: 'workflow',
    label: 'Editor',
    icon: 'M2.5 3h4v4h-4zM9.5 9h4v4h-4zM4.5 7v4h5',
  },
  {
    id: 'orchestrator',
    label: 'Orchestrator',
    icon: 'M2.5 13.5h11M4 11V8m4 3V3m4 8V6',
  },
  {
    id: 'evaluations',
    label: 'Evaluations',
    icon: 'm2.5 4.5 1.5 1.5L6.5 3M2.5 11 4 12.5 6.5 9.5M9 5h4.5M9 11.5h4.5',
  },
  {
    id: 'datasets',
    label: 'Datasets',
    icon: 'M2.5 3.5h11v9h-11zM2.5 6.5h11M2.5 9.5h11M6.5 6.5v6',
  },
  {
    id: 'docs',
    label: 'Docs',
    icon: 'M8 4.5C6.5 3.3 4.5 3 2.5 3v9c2 0 4 .3 5.5 1.5C9.5 12.3 11.5 12 13.5 12V3c-2 0-4 .3-5.5 1.5zm0 0v9',
  },
]
