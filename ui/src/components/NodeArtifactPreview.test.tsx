import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { NodeRecord } from '../core/audit'
import { emptyLive } from '../core/live'
import { useLive } from '../liveStore'
import { NodeArtifactPreview } from './NodeArtifactPreview'

function b64(s: string): string {
  return btoa(unescape(encodeURIComponent(s)))
}

function record(type: string, text: string): NodeRecord {
  return { state: 'succeeded', hash: 'abc123', type, content: b64(text) }
}

describe('NodeArtifactPreview', () => {
  it('renders nothing when the node has no artifact yet', () => {
    const { container } = render(
      <NodeArtifactPreview stepId="read-pr" record={{ state: 'pending' }} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the start of the output, with a way to copy or open it', () => {
    const longJSON = JSON.stringify({ a: 'x'.repeat(230), b: 1, c: 2, e: 5 })
    render(<NodeArtifactPreview stepId="read-pr" record={record('json', longJSON)} />)
    // The long text is what a person came for; the card says that there is more.
    expect(screen.getByText(/^x+$/)).toBeInTheDocument()
    expect(screen.queryByText('e')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 4 fields')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy output' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open output' })).toBeInTheDocument()
  })

  it('says how many fields of an answer the card shows', () => {
    render(<NodeArtifactPreview stepId="s" record={record('json', '{"a":1,"b":2,"c":3,"d":4,"e":5}')} />)
    expect(screen.getByText('4 of 5 fields')).toBeInTheDocument()
    expect(screen.queryByText('e')).not.toBeInTheDocument()
  })

  it('names the files and folders a step listed, not their JSON', () => {
    render(
      <NodeArtifactPreview
        stepId="list-files"
        record={record(
          'json',
          JSON.stringify({
            entries: [
              { name: 'go.mod', isDir: false, size: 1086 },
              { name: 'core', isDir: true, size: 736 },
            ],
          }),
        )}
      />,
    )
    expect(screen.getByText('1 folder, 1 file')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['core', 'go.mod'])
    fireEvent.click(screen.getByText('go.mod'))
    expect(screen.getByRole('dialog', { name: 'List Files output' })).toBeInTheDocument()
  })

  it('links to the page a web request made (REQ-UI-62)', () => {
    const output = { status: 200, body: '', bodyJson: { html_url: 'https://github.com/o/r/pull/7#review-1' } }
    render(<NodeArtifactPreview stepId="push" record={record('json', JSON.stringify(output))} />)
    const link = screen.getByRole('link', { name: 'Open on github.com' })
    expect(link).toHaveAttribute('href', 'https://github.com/o/r/pull/7#review-1')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('shows the first changed lines of a diff, and how much it changes (REQ-UI-63)', () => {
    const body = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new\n'
    render(<NodeArtifactPreview stepId="read-pr" record={record('json', JSON.stringify({ status: 200, body }))} />)
    expect(screen.getByText('Diff')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '1 added, 1 removed' })).toBeInTheDocument()
    expect(screen.getByText('-old')).toHaveAttribute('data-line', '-')
    expect(screen.getByText('+new')).toHaveAttribute('data-line', '+')
    expect(screen.queryByText(/diff --git/)).not.toBeInTheDocument()
  })

  it('starts at what changed in a file that was there, with the words a person approved (REQ-UI-67)', () => {
    const input = (content: string) => ({ op: 'write', path: 'src/main.go', content })
    const mutation = {
      paths: ['src/main.go'],
      text: 'content',
      diff: '--- a/src/main.go\n+++ b/src/main.go\n@@ -1,2 +1,2 @@\n one\n-old\n+two\n',
    }
    const events = [
      { type: 'ApprovalRequested', nodeId: 'save', payload: { checkpointId: 'c', mutation, input: input('one\ntwo\n') } },
      { type: 'ApprovalGranted', nodeId: 'save', payload: { checkpointId: 'c', edited: { nodeId: 'fixer' } } },
      { type: 'ToolCalled', nodeId: 'save', payload: { input: input('one\nthree\n') } },
    ]
    useLive.setState({ live: { ...emptyLive(['fixer', 'save']), events: events as never } })
    const answer = { summary: 'It renames the second line, because it was old.', content: 'one\nthree\n' }
    render(<NodeArtifactPreview stepId="fixer" record={record('json', JSON.stringify(answer))} ai />)
    expect(screen.getByText('main.go')).toBeInTheDocument()
    expect(screen.getByText('-old')).toBeInTheDocument()
    expect(screen.getByText('+three')).toBeInTheDocument()
    expect(screen.queryByText('+two')).not.toBeInTheDocument()
    const download = screen.getByRole('link', { name: 'Download output' })
    expect(download).toHaveAttribute('download', 'main.go')
    expect(download).toHaveAttribute('href', 'data:text/plain;charset=utf-8,one%0Athree%0A')
    useLive.setState({ live: emptyLive() })
  })

  it('shows a PDF as a file to open, not as its code (REQ-UI-63)', () => {
    const output = { contentBase64: 'JVBERi0xLjQ=', contentType: 'application/pdf' }
    render(<NodeArtifactPreview stepId="read" record={record('json', JSON.stringify(output))} />)
    expect(screen.getByText('8 B')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy output' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('Open it to read it here'))
    expect(screen.getByRole('dialog', { name: 'Read output' }).querySelector('object')).toBeInTheDocument()
  })

  it('summarizes a review artifact as verdict, score, and finding count', () => {
    render(
      <NodeArtifactPreview stepId="read-pr"
        record={record(
          'json',
          JSON.stringify({
            verdict: 'request-changes',
            score: 78,
            issues: [
              {
                severity: 'major',
                line: 42,
                message: 'State can be lost here.',
              },
            ],
          }),
        )}
      />,
    )
    expect(screen.getByText('request-changes')).toBeInTheDocument()
    expect(screen.getByText('78/100')).toBeInTheDocument()
    expect(screen.getByText('1 finding')).toBeInTheDocument()
    expect(screen.getByText('State can be lost here.')).toBeInTheDocument()
  })

  it('names the step, its cost and its time, and offers the output to keep', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(
      <NodeArtifactPreview
        stepId="read-pr"
        record={{ ...record('markdown', '# Hi'), costUsd: 0.0123 }}
        ai
        ms={4200}
        compact
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open output' }))
    const dialog = screen.getByRole('dialog', { name: 'Read PR output' })
    expect(dialog).toHaveAccessibleDescription(
      'markdown · took 4s · AI cost $0.0123',
    )
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'download',
      'read-pr.md',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith('# Hi')
    vi.unstubAllGlobals()
  })

  it('opens the full output and closes it when Escape cancels the dialog', () => {
    render(<NodeArtifactPreview stepId="read-pr" record={record('json', '{"a":1}')} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open output' }))
    const dialog = screen.getByRole('dialog', { name: 'Read PR output' })
    expect(within(dialog).getByText('a')).toBeInTheDocument()

    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
