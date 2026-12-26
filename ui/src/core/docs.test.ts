import { expect, it } from 'vitest'
import { parseDoc, searchDocs } from './docs'

const cli = {
  id: 'cli',
  file: 'cli.md',
  text: `# CLI

Every command.

## \`wee run <workflow.yaml>\`

Runs \`hello.yaml\` once. Then stops.

- **Inputs**: values a run asks for.
- **Limits**: the most it may spend, as in [caching](cli.md#wee-cache).

\`\`\`sh
wee run hello.yaml --budget 1
\`\`\`

| Flag | Default |
|------|---------|
| \`--quiet\` | off |

## \`wee cache\`

See [the guide](guide.md), [a file](budget.md) and <img src=x onerror=alert(1)>.
`,
}
const all = [cli, { id: 'guide', file: 'guide.md', text: '# Guide' }]

it('splits a page into sections with a name, a summary and what they hold', () => {
  const page = parseDoc(cli, all)
  expect(page.title).toBe('CLI')
  expect(page.intro).toEqual([{ kind: 'html', html: '<p>Every command.</p>\n' }])
  const [run] = page.sections
  expect(run).toMatchObject({
    id: 'cli-wee-run-workflow-yaml',
    label: 'wee run',
    // The period in the file name does not end the sentence.
    summary: 'Runs hello.yaml once.',
  })
  expect(run.title).toContain('&lt;workflow.yaml&gt;')
  expect(run.blocks.map(({ kind }) => kind)).toEqual(['html', 'terms', 'code', 'html'])
  expect(run.blocks[1]).toMatchObject({
    terms: [
      { name: 'Inputs', html: 'Values a run asks for.' },
      { name: 'Limits' },
    ],
  })
})

it('keeps links to its own pages in the view and drops unsafe HTML', () => {
  const { sections } = parseDoc(cli, all)
  expect(JSON.stringify(sections[0].blocks)).toContain(
    'data-doc-section=\\"cli-wee-cache\\"',
  )
  const html = JSON.stringify(sections[1].blocks)
  expect(html).toContain('data-doc-page=\\"guide\\"')
  expect(html).toContain('docs/budget.md')
  expect(html).not.toContain('onerror')
})

it('finds sections by every word, named ones first', () => {
  const { sections } = parseDoc(cli, all)
  const found = (query: string) =>
    searchDocs(sections, query).map(({ section }) => section.label)
  expect(found('cache')).toEqual(['wee cache'])
  expect(found('BUDGET hello')).toEqual(['wee run'])
  expect(found('wee')).toEqual(['wee run', 'wee cache'])
  expect(found('  ')).toEqual([])
  expect(found('budget nothing')).toEqual([])
  // Results read as text, without the marks of a list, a fence or a table.
  expect(sections[0].text).toMatch(/^[^|]*Inputs: .*--budget 1 Flag Default --quiet off$/)
  expect(sections[0].text).not.toMatch(/```|---| - /)
  expect(searchDocs(sections, '--budget')[0]).toMatchObject({ match: '--budget' })
})
