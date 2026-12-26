import { describe, expect, it } from 'vitest'

import { artifactIn, artifactSize, downloadName } from './artifact'

const b64 = (text: string) => btoa(unescape(encodeURIComponent(text)))
const from = (output: unknown, input?: Record<string, unknown>) =>
  artifactIn({ state: 'succeeded', type: 'json', hash: 'h', content: b64(JSON.stringify(output)) }, input)
const diff = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new\n'

describe('what a step made (REQ-UI-63)', () => {
  it('reads a web request by what came back, and links to the page a person can open', () => {
    const page = 'https://github.com/o/r/pull/7'
    expect(from({ status: 200, body: diff }, { method: 'GET', url: page })).toMatchObject({
      name: 'Diff', format: 'diff', link: page, status: 'HTTP 200', failed: false,
    })
    // The end of an address names a file, and a number or a version does not.
    const go = from({ status: 200, body: 'package a\n' }, { method: 'GET', url: 'https://x.test/v1/a.go?ref=main' })
    expect(go).toMatchObject({ name: 'a.go', format: 'text' })
    const list = from({ status: 200, body: '[{"id":1},{"id":2}]' }, { method: 'GET', url: 'https://x.test/api/v1.2' })!
    expect(list).toMatchObject({ name: 'JSON', format: 'json' })
    expect(artifactSize(list)).toBe('2 items')
    expect(from({ status: 404, body: '' }, { method: 'GET', url: page })).toMatchObject({ name: 'Response', failed: true })
  })

  it('shows the text a request published, not the answer of the site', () => {
    const input = { method: 'POST', url: 'https://api.github.com/x', bodyJson: { body: '**LGTM**', event: 'COMMENT' } }
    const answer = { status: 200, body: '{"html_url":"https://github.com/o/r/pull/7#review-1"}' }
    expect(from(answer, input)).toMatchObject({
      name: 'Published', format: 'markdown', text: '**LGTM**', link: 'https://github.com/o/r/pull/7#review-1',
    })
    // An address for programs is no page to open.
    expect(from({ status: 201, body: '{"id":1}' }, input)).toMatchObject({ name: 'Sent', link: undefined })
    // Refused, so nothing was published: the answer says why.
    expect(from({ status: 422, body: '{"message":"no"}' }, input)).toMatchObject({ format: 'json', failed: true })
  })

  it('reads a file by its name, whether the step read it or wrote it', () => {
    expect(from({ bytesWritten: 4 }, { op: 'write', path: 'docs/a.md', content: '# Hi' })).toMatchObject({
      name: 'a.md', format: 'markdown', text: '# Hi',
    })
    expect(from({ content: 'a: 1\n' }, { op: 'read', path: 'x/a.yaml' })).toMatchObject({ name: 'a.yaml', format: 'text' })
    const pdf = from({ contentBase64: 'JVBERi0xLjQ=', contentType: 'application/pdf' }, { op: 'read', path: 'a.pdf' })!
    expect(pdf).toMatchObject({ name: 'a.pdf', format: 'pdf' })
    expect(artifactSize(pdf)).toBe('8 B')
    expect(from({ content: '%PDF-1.4\nall plain' }, { op: 'read', path: 'b.pdf' })).toMatchObject({ format: 'pdf' })
    // Only what a browser draws and never runs is shown; the rest is a download.
    const page = from({ contentBase64: 'AP8=', contentType: 'application/xhtml+xml' })!
    expect(page.format).toBe('binary')
    expect(downloadName(page, 'get')).toBe('get.bin')
  })

  it('says how a command ended, and what Git printed', () => {
    expect(from({ command: 'npm', exitCode: 1, passed: false, stdout: 'FAIL', stderr: 'x', durationMs: 1 })).toMatchObject({
      name: 'Terminal', format: 'terminal', text: 'FAIL\nx', status: 'exit code 1', failed: true,
    })
    expect(from({ op: 'diff', output: diff })).toMatchObject({ name: 'Diff', format: 'diff' })
    expect(from({ op: 'add', output: '' })).toMatchObject({ name: 'git add', text: '' })
  })

  it('leaves an answer in fields to its own view, unless it is a single text', () => {
    expect(from({ label: 'bug', reason: 'x' })).toBeUndefined()
    expect(from({ verdict: 'approve', score: 1, issues: [] })).toBeUndefined()
    expect(from({ releaseNotes: '## New\n\n- a' })).toMatchObject({ name: 'Release Notes', format: 'markdown' })
    // Code in a field is not prose.
    expect(from({ source: 'func a() {\n\treturn\n}' })).toMatchObject({ format: 'text' })
  })
})
