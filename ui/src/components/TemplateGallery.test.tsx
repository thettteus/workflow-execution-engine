import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Template } from '../core/audit'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { TemplateGallery } from './TemplateGallery'

function resetStores() {
  useLive.getState().disconnect()
  useLive.setState({
    templates: [],
    templatesError: null,
    serverUrl: 'http://127.0.0.1:7676',
    loadTemplates: async () => {},
  })
  useWorkspace.setState({
    meta: {
      id: 'untitled',
      version: '0.1.0',
      budget: {
        maxCostUsd: 0,
        maxTokens: 0,
        maxDurationMs: 0,
        maxRetriesPerNode: 0,
      },
    },
    nodes: [],
    edges: [],
    selectedNodeId: null,
    fileName: null,
    error: null,
  })
}

describe('TemplateGallery', () => {
  beforeEach(() => {
    resetStores()
    vi.restoreAllMocks()
    vi.spyOn(liveClient, 'fetchLibrary').mockResolvedValue([])
  })

  it('renders nothing when closed', () => {
    render(<TemplateGallery open={false} onOpenChange={() => {}} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows template requirements before opening a workflow (REQ-UI-21)', async () => {
    useLive.setState({
      templates: [
        {
          name: 'pr-review',
          workflowId: 'pr-review',
          version: '1.1.0',
          nodeCount: 2,
          requiredConnections: ['openai'],
          tools: ['http'],
          writeCapable: false,
          expectedCostUsd: 0.03,
          expectedDurationMs: 90000,
          inputs: [
            {
              name: 'prUrl',
              required: true,
              description: 'PR diff URL',
              default: '',
            },
          ],
        },
      ],
    })
    render(<TemplateGallery open onOpenChange={() => {}} />)

    expect(await screen.findByText('PR Review')).toBeInTheDocument()
    const starters = within(
      screen.getByRole('region', { name: 'Read-only starters' }),
    )
    expect(starters.getByText(/2 steps/)).toBeInTheDocument()
    expect(starters.getByText('Cost cap $0.03')).toBeInTheDocument()
    expect(starters.getByText('Time limit 90s')).toBeInTheDocument()
    expect(starters.getByText('PR URL')).toBeInTheDocument()
    expect(starters.getByText('Required')).toBeInTheDocument()
    expect(
      starters.getByRole('button', { name: 'Open PR Review' }),
    ).toBeEnabled()
  })

  it('renders without crashing when tools/inputs arrive as null (server contract drift)', async () => {
    // Regression: a nil Go slice marshals to JSON `null`, not `[]` — caught
    // live when refactor-plan (no declared inputs) round-tripped through a
    // real GET /api/templates as "inputs": null before core/registry's
    // DeriveTemplateFacts was fixed to always return non-nil slices. The
    // client stays defensive even though the server is now fixed.
    useLive.setState({
      templates: [
        {
          name: 'refactor-plan',
          workflowId: 'refactor-plan',
          version: '1.0.0',
          nodeCount: 2,
          tools: null as unknown as string[],
          writeCapable: false,
          expectedCostUsd: 0.03,
          expectedDurationMs: 90000,
          inputs: null as unknown as Template['inputs'],
        },
      ],
    })
    render(<TemplateGallery open onOpenChange={() => {}} />)

    expect(await screen.findByText('Refactor Plan')).toBeInTheDocument()
    expect(
      screen.queryByRole('list', { name: 'Template inputs' }),
    ).not.toBeInTheDocument()
  })

  it('shows a write-capable badge for a template with a write-capable tool call', async () => {
    useLive.setState({
      templates: [
        {
          name: 'pr-review',
          workflowId: 'pr-review',
          version: '1.0.0',
          nodeCount: 2,
          tools: ['http'],
          writeCapable: false,
          expectedCostUsd: 0,
          expectedDurationMs: 0,
          inputs: [],
        },

        {
          name: 'bug-investigation',
          workflowId: 'bug-investigation',
          version: '1.0.0',
          nodeCount: 5,
          tools: ['filesystem', 'terminal'],
          writeCapable: true,
          expectedCostUsd: 0.3,
          expectedDurationMs: 120000,
          inputs: [],
        },
      ],
    })
    render(<TemplateGallery open onOpenChange={() => {}} />)

    expect(
      await screen.findByRole('button', { name: 'Open PR Review' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Approval required')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    expect(await screen.findByText('Approval required')).toBeInTheDocument()
    expect(
      within(
        screen.getByRole('region', { name: 'Advanced workflows' }),
      ).getByText(/filesystem, terminal/),
    ).toBeInTheDocument()
  })

  it('shows the complete workflows first, with the ones that ask for approval (REQ-UI-36)', async () => {
    const template = (name: string, writeCapable: boolean): Template => ({
      name,
      workflowId: name,
      version: '1.0.0',
      nodeCount: 5,
      tools: ['terminal'],
      writeCapable,
      expectedCostUsd: 0.1,
      expectedDurationMs: 60000,
      inputs: [],
    })
    useLive.setState({
      templates: [
        template('pr-review-autofix', true),
        template('pr-review', false),
        template('three-ways', true),
        template('deep-research', false),
      ],
    })
    render(<TemplateGallery open onOpenChange={() => {}} />)

    const first = await screen.findByRole('region', { name: 'Complete workflows' })
    expect(within(first).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Deep Research',
      'Three Ways',
    ])
    expect(within(first).getAllByText('Approval required')).toHaveLength(1)
    const starters = screen.getByRole('region', { name: 'Read-only starters' })
    expect(within(starters).queryByText('Deep Research')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    expect(screen.queryByText('Three Ways')).not.toBeInTheDocument()
    expect(screen.getByText('PR Review Autofix')).toBeInTheDocument()
  })

  it('shows a next step when no templates are configured (REQ-UI-20)', async () => {
    render(<TemplateGallery open onOpenChange={() => {}} />)
    expect(
      await screen.findByText(/No templates configured/),
    ).toBeInTheDocument()
  })

  it('clears the template load error when a retry succeeds (REQ-UI-21)', async () => {
    const loadTemplates = vi
      .fn()
      .mockImplementationOnce(async () =>
        useLive.setState({ templatesError: 'Server unavailable' }),
      )
      .mockImplementationOnce(async () =>
        useLive.setState({ templatesError: null }),
      )
    useLive.setState({ loadTemplates })
    render(<TemplateGallery open onOpenChange={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(
      await screen.findByText('No templates configured'),
    ).toBeInTheDocument()
    expect(loadTemplates).toHaveBeenCalledTimes(2)
  })

  it('clicking a card imports the template into the workspace and closes the gallery', async () => {
    useLive.setState({
      templates: [
        {
          name: 'pr-review-autofix',
          workflowId: 'pr-review-autofix',
          version: '1.0.0',
          nodeCount: 1,
          requiredConnections: ['openai'],
          tools: ['filesystem', 'git', 'http', 'terminal'],
          writeCapable: true,
          expectedCostUsd: 0.5,
          expectedDurationMs: 180000,
          inputs: [
            {
              name: 'prUrl',
              required: true,
              description: 'GitHub PR API URL',
              default: '',
            },
          ],
        },
      ],
    })
    vi.spyOn(liveClient, 'importTemplate').mockResolvedValue({
      workflowPath: 'pr-review-autofix/workflow.yaml',
      workflow: {
        id: 'pr-review-autofix',
        version: '1.0.0',
        nodes: [{ id: 'review', worker: 'reviewer@1.0.0' }],
        edges: [],
        budget: {
          maxCostUsd: 0,
          maxTokens: 0,
          maxDurationMs: 0,
          maxRetriesPerNode: 0,
        },
      },
    })
    const onOpenChange = vi.fn()
    render(<TemplateGallery open onOpenChange={onOpenChange} />)

    expect(await screen.findByText('Approval required')).toBeInTheDocument()
    expect(
      screen.getByText(/filesystem, git, http, terminal/),
    ).toBeInTheDocument()
    expect(screen.getByText('PR URL')).toBeInTheDocument()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Open PR Review Autofix' }),
    )

    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(useWorkspace.getState().meta.id).toBe('pr-review-autofix')
    expect(useWorkspace.getState().nodes.map((n) => n.id)).toEqual(['review'])
    expect(useWorkspace.getState().fileName).toBe(
      'pr-review-autofix/workflow.yaml',
    )
  })

  it('shows an error and keeps the gallery open when the import fails', async () => {
    useLive.setState({
      templates: [
        {
          name: 'pr-review-autofix',
          workflowId: 'pr-review-autofix',
          version: '1.0.0',
          nodeCount: 1,
          tools: [],
          writeCapable: false,
          expectedCostUsd: 0,
          expectedDurationMs: 0,
          inputs: [],
        },
      ],
    })
    vi.spyOn(liveClient, 'importTemplate').mockRejectedValue(
      new Error('unknown template'),
    )
    const onOpenChange = vi.fn()
    render(<TemplateGallery open onOpenChange={onOpenChange} />)

    fireEvent.click(
      await screen.findByRole('button', { name: 'Open PR Review Autofix' }),
    )

    await vi.waitFor(() =>
      expect(screen.getByText('unknown template')).toBeInTheDocument(),
    )
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('keeps saved workflows separate and filters them by name', async () => {
    vi.mocked(liveClient.fetchLibrary).mockResolvedValue([
      {
        id: 'pr-review-autofix-2',
        name: 'PR Review Autofix',
        path: 'workflow.yaml',
        workflowId: 'pr-review-autofix',
        version: '1.3.1',
        hash: 'hash',
        createdAt: '',
        updatedAt: '',
      },
    ])
    render(<TemplateGallery open onOpenChange={() => {}} />)
    expect(screen.queryByText('PR Review Autofix')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Saved workflows' }))
    expect(await screen.findByText('PR Review Autofix')).toBeInTheDocument()
    fireEvent.change(
      screen.getByRole('searchbox', { name: 'Filter saved workflows' }),
      { target: { value: 'audit' } },
    )
    expect(
      screen.getByText('No workflows match this name.'),
    ).toBeInTheDocument()
  })

  it('clicking outside (the backdrop) closes the gallery', () => {
    const onOpenChange = vi.fn()
    render(<TemplateGallery open onOpenChange={onOpenChange} />)
    // A click on the dialog element itself lands on its backdrop.
    fireEvent.click(screen.getByRole('dialog'))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
