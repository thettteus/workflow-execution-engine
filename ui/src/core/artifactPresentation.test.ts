import { describe, expect, it } from 'vitest'

import { publicLink, publishedLink, reviewResult, webAddress } from './artifactPresentation'
import type { Audit } from './audit'

const answer = (body: unknown) => ({ status: 201, body: JSON.stringify(body) })

describe('public links (REQ-UI-62)', () => {
  it('reads the page for people from what GitHub, GitLab and Bitbucket answer', () => {
    expect(publicLink(answer({ url: 'https://api.github.com/1', html_url: 'https://github.com/o/r/pull/7' }))).toBe(
      'https://github.com/o/r/pull/7',
    )
    expect(publicLink(answer({ web_url: 'https://gitlab.com/o/r' }))).toBe('https://gitlab.com/o/r')
    expect(publicLink(answer({ links: { html: { href: 'https://bitbucket.org/o' } } }))).toBe('https://bitbucket.org/o')
    expect(publicLink({ status: 200, body: '', bodyJson: { html_url: 'https://github.com/x' } })).toBe('https://github.com/x')
  })

  it('gives no link when there is none, or when it is not a web page', () => {
    expect(publicLink(answer({ url: 'https://api.github.com/1' }))).toBeUndefined()
    expect(publicLink({ status: 200, body: 'diff --git a b' })).toBeUndefined()
    // An answer from outside never becomes a script.
    expect(publicLink(answer({ html_url: 'javascript:alert(1)' }))).toBeUndefined()
    expect(webAddress('file:///etc/passwd')).toBeUndefined()
    // Only a web request's answer: an AI step may write anything.
    expect(publicLink({ html_url: 'https://github.com/x' })).toBeUndefined()
  })

  it('takes the link of a run from what it sent, not from what it read', () => {
    const http = (id: string, method: string) => ({ id, tool: { toolName: 'http', input: { method } } })
    const node = (page: string) => ({ state: 'succeeded', type: 'json', hash: page, content: btoa(JSON.stringify(answer({ html_url: page }))) })
    const audit = {
      workflow: { nodes: [http('send', 'POST'), http('read', 'GET')] },
      nodes: { send: node('https://github.com/sent'), read: node('https://github.com/read') },
    } as unknown as Audit
    expect(publishedLink(audit)).toBe('https://github.com/sent')
    expect(publishedLink({ ...audit, nodes: { read: audit.nodes.read } })).toBeUndefined()
  })
})

describe('a review', () => {
  it('may have findings that name no line', () => {
    const issue = { severity: 'high', message: 'Takes the percent as an amount', file: 'cart.py' }
    const review = { verdict: 'request_changes', score: 40 }
    expect(reviewResult({ ...review, issues: [issue] })?.issues).toEqual([issue])
    expect(reviewResult({ ...review, issues: [{ ...issue, line: '4' }] })).toBeUndefined()
  })
})
