import { useMemo, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { workflowLabel } from '../core/labels'
import type { Node as WFNode } from '../core/model'
import {
  joinCommand,
  notAllowed,
  outputsOf,
  splitCommand,
  type ValueChoice,
} from '../core/steps'
import type { ToolAccess } from '../liveClient'
import { useWorkspace } from '../store'
import { useToolAccess } from '../toolAccess'
import { useKnownWorkers } from '../workerModels'
import { Field, ListField, TypedField, ValueField, ValueSelect } from './fields'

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
export function ToolForm({ node, onChange }: { node: WFNode; onChange: (node: WFNode) => void }) {
  const choices = useValueChoices(node.id)
  const access = useToolAccess()
  const toolName = node.tool?.toolName ?? ''
  const input = node.tool?.input ?? {}
  const set = (changes: Input) =>
    onChange({ ...node, tool: { toolName, input: put(input, changes) } })
  const form = { input, set, choices }

  if (toolName === 'filesystem') return <FilesForm {...form} root={access?.workspaceRoot} />
  if (toolName === 'terminal')
    return (
      <>
        <CommandForm {...form} />
        <Permission node={node} access={access} />
      </>
    )
  if (toolName === 'http')
    return (
      <>
        <WebForm {...form} />
        <Permission node={node} access={access} />
      </>
    )
  if (toolName === 'git') return <GitForm {...form} root={access?.workspaceRoot} />
  return <p className="field-hint">Set this tool up as JSON under More settings.</p>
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
    Inside the workspace folder
    {root && (
      <>
        {' '}
        <code>{root}</code>
      </>
    )}
  </>
)

function FilesForm({ input, set, choices, root }: FormProps) {
  const op = str(input.op) || 'list'
  return (
    <>
      <Choice
        label="Action"
        value={op}
        options={[
          ['read', 'Read a file'],
          ['write', 'Write a file'],
          ['list', 'List a folder'],
        ]}
        onChange={(op) => set({ op })}
      />
      <ValueField
        label={op === 'list' ? 'Folder' : 'File'}
        value={str(input.path)}
        choices={choices}
        placeholder={op === 'list' ? '.' : 'docs/notes.md'}
        hint={<WorksIn root={root} />}
        onChange={(path) => set({ path })}
      />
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
          label="Use a value for Command"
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
      <TypedField
        label="Headers"
        rows={2}
        value={(input.headers ?? {}) as Record<string, string>}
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
      <label className="field-check">
        <input
          type="checkbox"
          checked={input.failOnStatus === true}
          onChange={(e) => set({ failOnStatus: e.target.checked || undefined })}
        />
        Fail the step when the server answers with an error
      </label>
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
              label="Use a value for Files"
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

/** Permission says what the workflow lets this step use, and exactly what to
 *  add when a run would refuse it. The person grants it in their own file. */
function Permission({ node, access }: { node: WFNode; access?: ToolAccess }) {
  const [copied, setCopied] = useState(false)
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
        {isCommand && ` Each command has ${access.timeoutMs / 1000} seconds.`}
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
      <button
        type="button"
        className="btn"
        onClick={() =>
          void navigator.clipboard.writeText(rule).then(
            () => setCopied(true),
            () => {},
          )
        }
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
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
  return useMemo(
    () => [
      ...sources.flatMap((node, i) =>
        outputsOf(node, workers[i]).map((field) => ({
          value: `\${${node.id}.${field}}`,
          label: field,
          from: `From ${workflowLabel(node.id)}`,
        })),
      ),
      ...(inputs ?? []).map(({ name }) => ({
        value: `\${input:${name}}`,
        label: name,
        from: 'Asked before a run',
      })),
    ],
    [sources, workers, inputs],
  )
}
