import { useState } from 'react'

import { answerFields } from '../core/answerSchema'
import type { FileChange } from '../core/definitionChanges'
import { countOf, workflowLabel } from '../core/labels'
import { countChanges } from '../core/lineDiff'
import type { Edge, Node, Worker } from '../core/model'
import { whatItReads } from '../core/steps'
import { DiffFiles, DiffStat } from './DiffView'
import { Part } from './fields'
import { StepIcon } from './StepIcon'

const LONG = 240

/** An AI step in a draft. What is different comes first, in red and green; the
 *  whole step is beside it in the words of its settings: what it is for, where
 *  it runs, on which model, and what it is told, returns and is measured by. */
export function DraftStep({
  node,
  worker,
  edges,
  about,
  changes,
  open,
  onChange,
}: {
  node: Node
  worker: Worker
  edges: Edge[]
  /** What the draft does to it, in a line. */
  about: string
  /** What is different in its definition. Empty for one without a version to
   *  compare with. */
  changes: FileChange[]
  /** Whether it starts open. */
  open: boolean
  /** Asks for a change of this step only. Unset once the draft was decided on. */
  onChange?: () => void
}) {
  const [whole, setWhole] = useState(false)
  const changed = changes.length > 0
  return (
    <details className="draft-step" open={open} data-part={node.id}>
      <summary>
        <StepIcon name="ai" />
        <span>
          <strong>{workflowLabel(node.id)}</strong>
          <small>{about}</small>
        </span>
        {changed && <DiffStat {...countChanges(changes.flatMap((file) => file.hunks))} />}
      </summary>
      {changed && (
        <div className="segmented" role="group" aria-label="What to show" data-arrows="x">
          <button type="button" aria-pressed={!whole} onClick={() => setWhole(false)}>
            Changes
          </button>
          <button type="button" aria-pressed={whole} onClick={() => setWhole(true)}>
            Whole step
          </button>
        </div>
      )}
      {changed && !whole ? (
        <DiffFiles files={changes} plain />
      ) : (
        <WholeStep node={node} worker={worker} edges={edges} />
      )}
      {onChange && (
        <button
          type="button"
          className="text-button"
          aria-label={`Change this: ${workflowLabel(node.id)}`}
          onClick={onChange}
        >
          Change this
        </button>
      )}
    </details>
  )
}

function WholeStep({ node, worker, edges }: { node: Node; worker: Worker; edges: Edge[] }) {
  const { contract, model } = worker
  const before = edges.filter((e) => e.to === node.id).map((e) => e.from)
  const after = edges.filter((e) => e.from === node.id).map((e) => e.to)
  const names = (steps: string[]) => steps.map(workflowLabel).join(', ')
  const answer = answerFields(contract.outputSchema)
  const facts = [
    [
      'Runs',
      [
        before.length > 0 ? `after ${names(before)}` : 'first',
        after.length > 0 ? `before ${names(after)}` : 'last',
      ].join(', '),
    ],
    ['Reads', whatItReads(node.contextPolicy ?? worker.contextPolicy, before)],
    [
      'Model',
      [
        model.model ? `${model.model} (${model.provider})` : 'chosen in Run',
        ...(model.cascade ?? []).map((next) => next.model),
      ].join(', then '),
    ],
    worker.tools.length > 0 && ['Tools', worker.tools.join(', ')],
    [
      'Retries',
      contract.maxRetries > 0
        ? `up to ${contract.maxRetries}, when the answer does not fit`
        : 'none',
    ],
  ].filter((fact) => fact !== false)

  return (
    <>
      <p>{worker.description || contract.goal}</p>
      <dl>
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Instructions text={worker.objective} />
      <div className="rows">
        {worker.constraints.length > 0 && (
          <Part label="Rules" value={countOf(worker.constraints, 'rule')}>
            <Lines of={worker.constraints} />
          </Part>
        )}
        <Part label="Answer" value={answer.map(({ name }) => name).join(', ') || 'Any fields'}>
          <ul className="draft-answer">
            {answer.map(({ name, holds, about }) => (
              <li key={name}>
                <code>{name}</code> {holds}
                {about && <small>{about}</small>}
              </li>
            ))}
          </ul>
          {contract.rules.length > 0 && <p>Rules for the answer</p>}
          <Lines of={contract.rules} />
        </Part>
        {contract.successCriteria.length > 0 && (
          <Part
            label="Success criteria"
            value={countOf(contract.successCriteria, 'criterion', 'criteria')}
          >
            <Lines of={contract.successCriteria} />
          </Part>
        )}
      </div>
    </>
  )
}

function Instructions({ text }: { text: string }) {
  const [whole, setWhole] = useState(text.length <= LONG)
  return (
    <section>
      <h4>Instructions</h4>
      <p data-whole={whole}>{text}</p>
      {!whole && (
        <button type="button" className="text-button" onClick={() => setWhole(true)}>
          Show all
        </button>
      )}
    </section>
  )
}

const Lines = ({ of }: { of: string[] }) => (
  <ul>
    {of.map((line) => (
      <li key={line}>{line}</li>
    ))}
  </ul>
)
