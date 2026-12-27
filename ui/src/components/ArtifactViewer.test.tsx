import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { NodeRecord } from '../core/audit'
import { emptyLive } from '../core/live'
import { useLive } from '../liveStore'
import { ArtifactViewer } from './ArtifactViewer'

function b64(s: string): string {
  return btoa(unescape(encodeURIComponent(s)))
}

function record(
  type: string,
  text: string,
  extra: Partial<NodeRecord> = {},
): NodeRecord {
  return {
    state: 'succeeded',
    hash: 'abc123',
    type,
    content: b64(text),
    ...extra,
  }
}

describe('ArtifactViewer', () => {
  it('shows a placeholder when there is no artifact yet', () => {
    render(<ArtifactViewer record={{ state: 'pending' }} />)
    expect(screen.getByText('No output yet')).toBeInTheDocument()
  })

  it('shows an answer by its fields, with the JSON itself one press away', () => {
    render(
      <ArtifactViewer record={record('json', '{"count":90,"items":[]}')} />,
    )
    expect(screen.getByText('count').nextSibling).toHaveTextContent('90')
    fireEvent.click(screen.getByRole('button', { name: 'JSON' }))
    expect(screen.getByText(/"count": 90/)).toBeInTheDocument()
  })

  it('opens a file that was there before at what changed in it (REQ-UI-67)', () => {
    const diff = '--- a/main.go\n+++ b/main.go\n@@ -1,2 +1,2 @@\n one\n-old\n+two\n'
    const input = { op: 'write', path: 'main.go', content: 'one\ntwo\n' }
    useLive.setState({
      live: {
        ...emptyLive(['save']),
        events: [
          {
            type: 'ApprovalRequested',
            nodeId: 'save',
            payload: { checkpointId: 'c', mutation: { operation: 'filesystem.write', paths: ['main.go'], text: 'content', diff }, input },
          },
          { type: 'ToolCalled', nodeId: 'save', payload: { input } },
        ] as never,
      },
    })
    render(<ArtifactViewer record={record('json', '{"bytesWritten":8}')} step="save" />)
    expect(screen.getByRole('button', { name: 'Changes', pressed: true })).toBeInTheDocument()
    expect(screen.getByText('old')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Formatted' }))
    expect(screen.queryByText('old')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'JSON' }))
    expect(screen.getByText(/"bytesWritten": 8/)).toBeInTheDocument()

    // The AI step that wrote the file shows the same change, not a new file.
    cleanup()
    const answer = JSON.stringify({ summary: 'Renames it.', content: 'one\ntwo\n' })
    render(<ArtifactViewer record={record('json', answer)} step="fixer" />)
    expect(screen.getByText('Renames it.')).toBeInTheDocument()
    expect(screen.getByText('old')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'main.go')

    // An answer that is only the text has no other fields.
    cleanup()
    const { container } = render(<ArtifactViewer record={record('json', '"one\\ntwo\\n"')} step="fixer" />)
    expect(screen.getByText('old')).toBeInTheDocument()
    expect(container.querySelector('dt')).toBeNull()
    useLive.setState({ live: emptyLive() })
  })

  it('renders a review result as a verdict and findings instead of a JSON tree', () => {
    render(
      <ArtifactViewer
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
    expect(screen.getByText('major')).toBeInTheDocument()
    expect(screen.getByText('line 42')).toBeInTheDocument()
    expect(screen.getByText('State can be lost here.')).toBeInTheDocument()
    expect(screen.queryByText('verdict')).not.toBeInTheDocument()
  })

  it('shows what a web request brought, and how the site answered', () => {
    render(<ArtifactViewer record={record('json', JSON.stringify({ status: 404, body: 'hello\nworld' }))} />)
    expect(screen.getByText('HTTP 404')).toHaveAttribute('data-failed', 'true')
    expect(screen.getByText(/hello/)).toBeInTheDocument()
  })

  it('shows a PDF and an image as themselves, ready to download whole (REQ-UI-63)', () => {
    const show = (contentType: string, bodyBase64: string) =>
      render(
        <ArtifactViewer
          name="get"
          record={record('json', JSON.stringify({ status: 200, body: '', bodyBase64, contentType }))}
        />,
      )
    const pdf = show('application/pdf', 'JVBERi0xLjQ=')
    expect(pdf.container.querySelector('object')).toHaveAttribute('type', 'application/pdf')
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument()
    const download = screen.getByRole('link', { name: 'Download' })
    expect(download).toHaveAttribute('href', 'data:application/pdf;base64,JVBERi0xLjQ=')
    expect(download).toHaveAttribute('download', 'get.pdf')
    pdf.unmount()

    show('image/png', 'iVBORw0KGgo=')
    expect(screen.getByRole('img', { name: 'Image' })).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=')
    // A page from outside is a file to download, never a page inside this one.
    show('application/xhtml+xml', 'AP8=')
    expect(screen.getByText(/A file of type application\/xhtml\+xml, which has no preview/)).toBeInTheDocument()
  })

  it('reads the long texts of an answer as texts, below its short fields (REQ-UI-63)', () => {
    const answer = { verdict: 'approve', score: 90, issues: [], prBody: '## Why\n\n- It was **slow**' }
    render(<ArtifactViewer record={record('json', JSON.stringify(answer))} />)
    expect(screen.getByText('90/100')).toBeInTheDocument()
    expect(screen.getByText('PR Body')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Why' })).toBeInTheDocument()
    expect(screen.getByRole('listitem')).toHaveTextContent('It was slow')
  })

  it('renders generated code with its language, path, and summary', () => {
    render(
      <ArtifactViewer
        record={record(
          'json',
          JSON.stringify({
            language: 'go',
            path: 'pkg/widget_test.go',
            code: 'func TestWidget(t *testing.T) {}',
            summary: 'Covers the primary widget behavior.',
          }),
        )}
      />,
    )
    expect(screen.getAllByText('go').length).toBeGreaterThan(0)
    expect(screen.getByText('pkg/widget_test.go')).toBeInTheDocument()
    expect(
      screen.getByText('Covers the primary widget behavior.'),
    ).toBeInTheDocument()
    expect(document.body).toHaveTextContent('func TestWidget')
    expect(screen.getByRole('combobox', { name: 'code language' })).toHaveValue(
      'go',
    )
    expect(screen.getByRole('button', { name: 'Wrap' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'download',
      'widget_test.go',
    )
    expect(screen.getByText(/1 line ·/)).toBeInTheDocument()
  })

  it('lets code artifacts change language and wrapping without raw JSON', () => {
    render(<ArtifactViewer record={record('code', 'const value = 1')} />)

    fireEvent.change(screen.getByRole('combobox', { name: 'code language' }), {
      target: { value: 'javascript' },
    })
    expect(screen.getByRole('combobox', { name: 'code language' })).toHaveValue(
      'javascript',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Wrap' }))
    expect(screen.getByRole('button', { name: 'No wrap' })).toBeInTheDocument()
  })

  it('renders a risk report as dimension bars, findings, and actions', () => {
    render(
      <ArtifactViewer
        record={record(
          'json',
          JSON.stringify({
            risk: 'high',
            score: 68,
            summary: 'The change touches a sensitive persistence path.',
            dimensions: [
              {
                name: 'Behavior',
                score: 72,
                summary: 'State transitions changed.',
              },
            ],
            findings: [
              {
                severity: 'major',
                area: 'wallet',
                message: 'Migration coverage is missing.',
              },
            ],
            actions: ['Add a migration regression test.'],
          }),
        )}
      />,
    )
    expect(screen.getByText('high risk')).toBeInTheDocument()
    expect(screen.getByLabelText('Risk dimensions')).toBeInTheDocument()
    expect(screen.getByText('Behavior')).toBeInTheDocument()
    expect(
      screen.getByText('Migration coverage is missing.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Add a migration regression test.'),
    ).toBeInTheDocument()
  })

  it('renders a multi-line string field as real pre-formatted text, not an escaped one-liner', () => {
    const code = 'package uuid\n\nfunc f() {\n\treturn\n}'
    render(
      <ArtifactViewer
        record={record('json', JSON.stringify({ content: code }))}
      />,
    )
    // JSON.stringify(code) would appear as one line with literal "\n" — a
    // real <pre> with the raw string preserves actual newlines instead.
    const pre = screen.getByText(
      (_, el) => el?.tagName === 'PRE' && el.textContent === code,
    )
    expect(pre).toBeInTheDocument()
    expect(screen.queryByText(/\\n/)).not.toBeInTheDocument()
  })

  it('sanitizes Markdown/Report content through marked + DOMPurify (no script execution)', () => {
    render(
      <ArtifactViewer
        record={record(
          'markdown',
          '# Title\n\n<script>window.__xss = true</script>\n\nbody',
        )}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Title' })).toBeInTheDocument()
    expect(document.querySelector('script')).toBeNull()
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined()
  })

  it('shows a diff file by file, with what it adds and removes', () => {
    const diff = [
      'diff --git a/a.txt b/a.txt',
      'index e69de29..4b825dc 100644',
      '--- a/a.txt',
      '+++ b/a.txt',
      '@@ -1 +1,2 @@',
      '-old line',
      '+new line',
      '+second line',
      'diff --git a/gone.txt b/gone.txt',
      'deleted file mode 100644',
      '--- a/gone.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-last words',
      '',
    ].join('\n')
    // The same view, whether it is the output or the body of a web request.
    for (const output of [
      record('diff', diff),
      record('json', JSON.stringify({ status: 200, body: diff })),
    ]) {
      const { container, unmount } = render(<ArtifactViewer record={output} />)
      expect(screen.getByText('2 changed files').parentElement).toHaveTextContent(
        '2 changed files with 2 additions and 2 deletions',
      )
      expect(screen.getByText('a.txt')).toBeInTheDocument()
      expect(
        screen.getByRole('img', { name: '2 added, 1 removed' }),
      ).toBeInTheDocument()
      expect(screen.getByText('@@ -1 +1,2 @@')).toBeInTheDocument()
      expect(screen.getByText('gone.txt')).toBeInTheDocument()
      expect(screen.getByText('Deleted')).toBeInTheDocument()
      const lines = (kind: string) =>
        [...container.querySelectorAll(`.diff-code-${kind}`)].map(
          (line) => line.textContent,
        )
      expect(lines('insert')).toEqual(['new line', 'second line'])
      expect(lines('delete')).toEqual(['old line', 'last words'])

      fireEvent.click(screen.getByRole('button', { name: 'Split' }))
      expect(screen.getByRole('button', { name: 'Split' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      expect(lines('insert')).toEqual(['new line', 'second line'])
      unmount()
    }
  })

  it('does not crash on diff content that is not a well-formed unified diff', () => {
    // gitdiff-parser (react-diff-view's parser) is lenient rather than
    // throwing on garbage input; the component's try/catch exists for inputs
    // that do throw. Either way, rendering must not crash the Inspector.
    expect(() =>
      render(<ArtifactViewer record={record('diff', 'not a real diff')} />),
    ).not.toThrow()
  })

  it("renders a TestResult artifact's pass/fail summary", () => {
    render(
      <ArtifactViewer
        record={record(
          'test-result',
          JSON.stringify({
            passed: false,
            summary: '2 failed',
            output: 'FAIL foo_test.go',
          }),
        )}
      />,
    )
    expect(screen.getByText('fail')).toBeInTheDocument()
    expect(screen.getByText('2 failed')).toBeInTheDocument()
    expect(screen.getByText('FAIL foo_test.go')).toBeInTheDocument()
    expect(screen.getByText('FAIL foo_test.go').closest('pre')).toHaveClass(
      'max-h-[52vh]',
    )
  })

  it('lists a folder as files and folders, and copies the recorded output', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const output = {
      entries: [
        { name: 'AGENTS.md', isDir: false, size: 5175 },
        { name: 'docs', isDir: true, size: 864 },
      ],
    }
    render(<ArtifactViewer record={record('json', JSON.stringify(output))} />)
    expect(screen.getByText('1 folder, 1 file')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'docsfolder',
      'AGENTS.md5.1 KB',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(JSON.parse(writeText.mock.calls[0][0])).toEqual(output)
    vi.unstubAllGlobals()
  })

  it('shows what a command printed as text, and copies that text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const result = { command: 'go', exitCode: 1, passed: false, stdout: 'ok a\nFAIL b', stderr: 'exit status 1', durationMs: 3 }
    render(<ArtifactViewer record={record('test-result', JSON.stringify(result))} name="test" />)
    expect(screen.getByText('exit code 1')).toHaveAttribute('data-failed', 'true')
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'test.txt')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith('ok a\nFAIL b\nexit status 1')
    vi.unstubAllGlobals()
  })

  it('shows the file that a step wrote, as it reads, and the output one press away', () => {
    const input = { op: 'write', path: 'notes/review.md', content: '# Before you merge\n' }
    const call = { type: 'ToolCalled' as const, timestamp: '', executionId: 'e1', prevHash: '', nodeId: 'save', payload: { input } }
    useLive.setState({ live: { ...emptyLive(), events: [call] } })
    const wrote = record('json', '{"bytesWritten":19}')
    const { rerender } = render(<ArtifactViewer record={wrote} name="save" step="save" />)
    expect(screen.getByRole('heading', { name: 'Before you merge' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'review.md')
    fireEvent.click(screen.getByRole('button', { name: 'JSON' }))
    expect(screen.getByText(/"bytesWritten": 19/)).toBeInTheDocument()
    // Another step, or a run that is not on screen: only what was recorded.
    rerender(<ArtifactViewer record={wrote} name="other" key="other" />)
    expect(screen.getByText('bytesWritten')).toBeInTheDocument()
    useLive.setState({ live: emptyLive() })
  })

  it('renders a File artifact as a download link', () => {
    render(<ArtifactViewer record={record('file', 'binary-ish content')} name="build" />)
    const link = screen.getByRole('link', { name: 'Download' })
    expect(link).toHaveAttribute('download', 'build.bin')
    expect(link.getAttribute('href')).toMatch(
      /^data:application\/octet-stream;base64,/,
    )
  })

  it('falls back to a raw view for an unrecognized artifact type', () => {
    render(<ArtifactViewer record={record('mystery-type', 'plain content')} />)
    expect(screen.getByText('plain content')).toBeInTheDocument()
  })
})
