import { useMemo, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { standingScope } from '../core/approvals'
import { workflowLabel } from '../core/labels'
import type { Node as WFNode } from '../core/model'
import {
  joinCommand,
  notAllowed,
  outputsOf,
  splitCommand,
  stepLook,
  type ValueChoice,
} from '../core/steps'
import type { ToolAccess } from '../liveClient'
import { inputRef, searchUses, type SearchUse } from '../core/searchModels'
import { useLive } from '../liveStore'
import { useLocalModels, useModelGroups } from '../modelSelection'
import { useInputValues } from '../runInputs'
import { useWorkspace } from '../store'
import { useAskingSteps, useToolAccess } from '../toolAccess'
import { useKnownWorkers } from '../workerModels'
import { CopyButton } from './CopyButton'
import { ModelName, ModelPicker } from './ModelPicker'
import { Field, ListField, Part, Row, Switch, TypedField, ValueField, ValueSelect } from './fields'

type Input = Record<string, unknown>

const str = (value: unknown) => (typeof value === 'string' ? value : '')
const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : [])

// A key left empty is left out, as a hand-written file would.
function put(input: Input, changes: Input): Input {
  return Object.fromEntries(
    Object.entries({ ...input, ...changes }).filter(([, value]) => value !== undefined),
  )
}

/** ToolForm sets up a tool step by what it should do, in place of raw JSON
 *  (REQ-UI-42). A tool the editor does not know keeps the JSON alone. */
export function ToolForm({
  node,
  onChange,
  children,
}: {
  node: WFNode
  onChange: (node: WFNode) => void
  /** What every step has, listed after the options of this tool. */
  children?: ReactNode
}) {
  const choices = useValueChoices(node.id)
  const { access, standing, askAgain } = useToolAccess()
  const asks = useAskingSteps().includes(node.id)
  const toolName = node.tool?.toolName ?? ''
  const input = node.tool?.input ?? {}
  const set = (changes: Input) =>
    onChange({ ...node, tool: { toolName, input: put(input, changes) } })
  const form = { input, set, choices }

  const Form = forms[toolName]
  return (
    <>
      {Form ? (
        <Form {...form} root={access?.workspaceRoot} />
      ) : (
        <p className="field-hint">Set this tool up as JSON under Advanced.</p>
      )}
      {(toolName === 'terminal' || toolName === 'http') && (
        <Permission node={node} access={access} />
      )}
      <div className="rows">
        {asks && (
          <div>
            <span className="row-text">
              <strong>Asks you first</strong>
              <small>
                The run stops here and shows you the change before it makes it. When you approve
                it, you can let later runs do the same without asking.
              </small>
            </span>
          </div>
        )}
        {standing
          .filter((approval) => approval.nodeId === node.id)
          .map(({ key, mutation, approvedAt }) => (
            <div key={key}>
              <span className="row-text">
                <strong>Runs without asking</strong>
                <small>
                  It may {standingScope(mutation)}. You approved this on{' '}
                  {new Date(approvedAt).toLocaleDateString()}.
                </small>
              </span>
              <button type="button" className="btn" onClick={() => askAgain(key)}>
                Ask again
              </button>
            </div>
          ))}
        {toolName === 'http' && <WebOptions input={input} set={set} />}
        {children}
      </div>
    </>
  )
}

interface FormProps {
  input: Input
  set: (changes: Input) => void
  choices: ValueChoice[]
  root?: string
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: [string, string][]
  onChange: (value: string) => void
}) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

const WorksIn = ({ root }: { root?: string }): ReactNode => (
  <>
    Works inside{' '}
    {root ? (
      <code title={root}>{root.split('/').filter(Boolean).at(-1) ?? root}</code>
    ) : (
      'the workspace folder'
    )}
    .
  </>
)

const lines = (value: unknown) => [value].flat().map(str).join('\n')
const listed = (text: string) => (text.includes('\n') ? text.split('\n') : text)

function FilesForm({ input, set, choices, root }: FormProps) {
  const op = str(input.op) || 'list'
  const folder = op === 'list' || op === 'contents' || op === 'search'
  return (
    <>
      <Choice
        label="Action"
        value={op}
        options={[
          ['read', 'Read a file'],
          ['write', 'Write a file'],
          ['list', 'List a folder'],
          ['contents', 'List pages and headings'],
          ['search', 'Search documents'],
        ]}
        onChange={(op) => set({ op })}
      />
      <ValueField
        label={folder ? 'Folder' : 'File'}
        value={str(input.path)}
        choices={choices}
        placeholder={folder ? '.' : 'docs/notes.md'}
        hint={<WorksIn root={root} />}
        onChange={(path) => set({ path })}
      />
      {op === 'search' && (
        <>
          <ValueField
            label="Words to find"
            value={lines(input.query)}
            choices={choices}
            rows={3}
            hint="One text on each line. They count together."
            onChange={(query) => set({ query: listed(query) })}
          />
          <ValueField
            label="Sections to give first (optional)"
            value={lines(input.sections)}
            choices={choices}
            rows={2}
            placeholder="docs/prices.md > Discounts"
            hint="One on each line: a page, or a page and one of its headings. Then comes what the search finds."
            onChange={(sections) => set({ sections: sections ? listed(sections) : undefined })}
          />
          <ValueField
            label="Leave out what a search gave (optional)"
            value={str(input.skip)}
            choices={choices}
            hint="The content of an earlier search. This one gives other passages."
            onChange={(skip) => set({ skip: skip || undefined })}
          />
          <SearchModels input={input} set={set} />
        </>
      )}
      {(op === 'contents' || op === 'search') && (
        <TypedField
          label="Most characters to give"
          value={input.maxCharacters}
          read={(text) => Number(text.replace(/\D/g, '')) || undefined}
          write={(value) => (typeof value === 'number' ? String(value) : '')}
          placeholder="16000"
          hint="Four characters are about one token. Give a large model more."
          onChange={(maxCharacters) => set({ maxCharacters })}
        />
      )}
      {op === 'write' && (
        <ValueField
          label="Content"
          value={str(input.content)}
          choices={choices}
          rows={5}
          onChange={(content) => set({ content })}
        />
      )}
    </>
  )
}

/** The models that help a search, each named here or asked for in Run. */
function SearchModels({ input, set }: Pick<FormProps, 'input' | 'set'>) {
  const server = useLive((s) => s.serverUrl)
  const groups = useModelGroups(server, useLocalModels(server).servers)
  // The input that asks for it in Run: the one the step reads, or a new one.
  const asking = (use: SearchUse) =>
    /^\$\{.+\}$/.test(str(input[use])) ? str(input[use]) : inputRef(use)

  function choose(use: SearchUse, value: string) {
    set({
      [use]: value || undefined,
      ...(use === 'embedding' && !value && { questionPrefix: undefined }),
    })
    // The input comes and goes with the choice, so Run asks for what is used.
    const { meta, setMeta, nodes } = useWorkspace.getState()
    const description = searchUses[use].input
    const declared = meta.inputs?.some(({ name }) => name === use)
    if (value === inputRef(use) && !declared)
      setMeta({ ...meta, inputs: [...(meta.inputs ?? []), { name: use, description }] })
    else if (declared && !JSON.stringify(nodes.map((n) => n.data.node)).includes(inputRef(use)))
      setMeta({
        ...meta,
        inputs: meta.inputs?.filter((d) => d.name !== use || d.description !== description),
      })
  }

  return (
    <div className="rows">
      {(Object.keys(searchUses) as SearchUse[]).map((use) => {
        const { label, help, off, offHelp, list } = searchUses[use]
        const value = str(input[use])
        return (
          <Part
            key={use}
            label={label}
            value={
              !value ? (
                off
              ) : value === asking(use) ? (
                'Chosen in Run'
              ) : (
                <ModelName value={value} groups={groups} />
              )
            }
          >
            {(close) => (
              <>
                <p className="field-hint">{help}</p>
                <ModelPicker
                  label={label}
                  kind={list}
                  value={value}
                  groups={groups}
                  others={[
                    { value: '', label: off, help: offHelp },
                    {
                      value: asking(use),
                      label: 'Chosen in Run',
                      help: 'Each run asks for it, and can go without one.',
                    },
                  ]}
                  onChange={(next) => choose(use, next)}
                  onDone={close}
                />
              </>
            )}
          </Part>
        )
      })}
      {str(input.embedding) && (
        <Part
          label="Text before the question"
          value={str(input.questionPrefix).split('\n')[0] || 'None'}
        >
          <TypedField
            label="Text before the question"
            hideLabel
            rows={2}
            value={str(input.questionPrefix)}
            read={(text) => text}
            write={(text) => text}
            hint="Some embedding models find more when a sentence comes before the question. The page of the model says which one."
            onChange={(text) => set({ questionPrefix: text || undefined })}
          />
        </Part>
      )}
    </div>
  )
}

function CommandForm({ input, set, choices }: FormProps) {
  const args = list(input.args)
  return (
    <TypedField
      label="Command"
      value={{ command: str(input.command), args }}
      read={splitCommand}
      write={({ command, args }) => joinCommand(command, args)}
      placeholder="npm test"
      hint="One program and its arguments. Pipes and && do not work here; put them in a script."
      action={
        <ValueSelect
          label="Insert data for Command"
          choices={choices}
          onPick={(value) => set({ args: [...args, value] })}
        />
      }
      onChange={({ command, args }) =>
        set({ command, args: args.length > 0 ? args : undefined })
      }
    />
  )
}

const readHeaders = (text: string) =>
  Object.fromEntries(
    text.split('\n').flatMap((line) => {
      const at = line.indexOf(':')
      return at > 0 ? [[line.slice(0, at).trim(), line.slice(at + 1).trim()]] : []
    }),
  )
const writeHeaders = (headers: Record<string, string>) =>
  Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n')

// A body that reads as a JSON object is sent as one, so it can hold values from
// the run; anything else is sent as text.
function readBody(text: string): Input {
  try {
    const body: unknown = JSON.parse(text)
    if (body && typeof body === 'object' && !Array.isArray(body))
      return { bodyJson: body, body: undefined }
  } catch {
    // Not JSON: text.
  }
  return { bodyJson: undefined, body: text || undefined }
}

function WebForm({ input, set, choices }: FormProps) {
  const method = str(input.method) || 'GET'
  return (
    <>
      <Choice
        label="Action"
        value={method}
        options={[
          ['GET', 'Get data (GET)'],
          ['POST', 'Send data (POST)'],
        ]}
        onChange={(method) => set({ method })}
      />
      <ValueField
        label="URL"
        value={str(input.url)}
        choices={choices}
        placeholder="https://api.example.com/items"
        onChange={(url) => set({ url })}
      />
      {method === 'POST' && (
        <TypedField
          label="Data"
          rows={4}
          value={{ bodyJson: input.bodyJson, body: input.body } as Input}
          read={readBody}
          write={({ bodyJson, body }) =>
            bodyJson ? JSON.stringify(bodyJson, null, 2) : str(body)
          }
          placeholder={'{ "text": "Done" }'}
          hint={
            choices.length > 0 && (
              <>
                In JSON, a field can be a value from the run:{' '}
                <code>{`"${choices[0].value}"`}</code>
              </>
            )
          }
          onChange={set}
        />
      )}
    </>
  )
}

function WebOptions({ input, set }: Pick<FormProps, 'input' | 'set'>) {
  const headers = (input.headers ?? {}) as Record<string, string>
  return (
    <>
      <Row label="Stop on a server error" help="Off: the next step gets the error as an answer.">
        {(field) => (
          <Switch
            {...field}
            checked={input.failOnStatus === true}
            onChange={(on) => set({ failOnStatus: on || undefined })}
          />
        )}
      </Row>
      <Part label="Headers" value={Object.keys(headers).join(', ') || 'None'}>
        <TypedField
          label="Headers"
          hideLabel
          rows={2}
          value={headers}
          read={readHeaders}
          write={writeHeaders}
          placeholder="Accept: application/json"
          hint={
            <>
              One on each line. For a secret, use <code>{'${env:NAME}'}</code>.
            </>
          }
          onChange={(headers) =>
            set({ headers: Object.keys(headers).length > 0 ? headers : undefined })
          }
        />
      </Part>
    </>
  )
}

function GitForm({ input, set, choices, root }: FormProps) {
  const op = str(input.op) || 'status'
  const paths = list(input.paths)
  return (
    <>
      <Choice
        label="Action"
        value={op}
        options={[
          ['diff', 'Show changes'],
          ['status', 'List changed files'],
          ['branch', 'Create a branch'],
          ['add', 'Stage files'],
          ['commit', 'Commit'],
        ]}
        onChange={(op) => set({ op })}
      />
      {op === 'add' && (
        <ListField
          label="Files"
          value={paths}
          placeholder="src/app.ts"
          hint="One on each line. Use . for every change."
          action={
            <ValueSelect
              label="Insert data for Files"
              choices={choices}
              onPick={(value) => set({ paths: [...paths, value] })}
            />
          }
          onChange={(paths) => set({ paths })}
        />
      )}
      {op === 'commit' && (
        <ValueField
          label="Message"
          value={str(input.message)}
          choices={choices}
          onChange={(message) => set({ message })}
        />
      )}
      {op === 'branch' && (
        <ValueField
          label="Branch name"
          value={str(input.name)}
          choices={choices}
          hint="Leave empty to list the branches."
          onChange={(name) => set({ name: name || undefined })}
        />
      )}
      <p className="field-hint">
        <WorksIn root={root} />
      </p>
    </>
  )
}

const forms: Record<string, (props: FormProps) => ReactNode> = {
  filesystem: FilesForm,
  terminal: CommandForm,
  http: WebForm,
  git: GitForm,
}

/** Permission says what the workflow lets this step use, and exactly what to
 *  add when a run would refuse it. The person grants it in their own file. */
function Permission({ node, access }: { node: WFNode; access?: ToolAccess }) {
  if (!access) return null
  const isCommand = node.tool?.toolName === 'terminal'
  const allowed = isCommand ? access.commands : access.hosts
  const refused = notAllowed(node, access)
  if (!refused)
    return (
      <p className="field-hint">
        {allowed.length > 0
          ? `This workflow may ${isCommand ? 'run' : 'reach'} ${allowed.join(', ')}.`
          : `This workflow may not ${isCommand ? 'run any command' : 'reach any site'} yet.`}
        {isCommand &&
          ` Each command has ${access.timeoutMs / 1000} seconds. It gets no keys, except those that ${access.configFile} names under terminal.env.`}
      </p>
    )
  const rule = `${refused.list}:\n  allow: [${[...allowed, refused.name].join(', ')}]`
  return (
    <div className="permission" role="status">
      <p>
        <strong>
          This workflow may not {isCommand ? 'run' : 'reach'} {refused.name} yet
        </strong>
        , so this step would fail. To allow it, put this in <code>{access.configFile}</code>:
      </p>
      <pre>{rule}</pre>
      <CopyButton text={rule} />
    </div>
  )
}

/** The values a field of this step can take: the inputs of a run, and what the
 *  steps connected before it hand over. */
function useValueChoices(id: string): ValueChoice[] {
  const inputs = useWorkspace((s) => s.meta.inputs)
  const sources = useWorkspace(
    useShallow((s) =>
      s.nodes
        .filter((n) => s.edges.some((e) => e.source === n.id && e.target === id))
        .map((n) => n.data.node),
    ),
  )
  const workers = useKnownWorkers(sources.map((node) => node.worker ?? ''))
  const given = useInputValues()
  return useMemo(
    () => [
      ...sources.flatMap((node, i) =>
        outputsOf(node, workers[i]).map((field) => ({
          value: `\${${node.id}.${field}}`,
          label: field,
          from: `From ${workflowLabel(node.id)}`,
          icon: stepLook(node).icon,
        })),
      ),
      ...(inputs ?? []).map(({ name }) => ({
        value: `\${input:${name}}`,
        label: name,
        from: 'Asked before a run',
        given: given[name] ?? '',
      })),
    ],
    [sources, workers, inputs, given],
  )
}
