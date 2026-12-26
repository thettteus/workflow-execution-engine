import { useState } from 'react'

import { answerFields } from '../core/answerSchema'
import { countOf, workflowLabel } from '../core/labels'
import type { Edge, Node, Worker } from '../core/model'
import { whatItReads } from '../core/steps'
import { Part } from './fields'
import { StepIcon } from './StepIcon'

const LONG = 240

/** An AI step that a draft adds, in the words of the step's settings: what it is
 *  for, where it runs, on which model, and what it is told, returns and is
 *  measured by. */
export function DraftStep({
  node,
  worker,
  edges,
  open,
}: {
  node: Node
  worker: Worker
  edges: Edge[]
  /** Whether it starts open. */
  open: boolean
}) {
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
        `${model.model} (${model.provider})`,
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
    <details className="draft-step" open={open}>
      <summary>
        <StepIcon name="ai" />
        <span>
          <strong>{workflowLabel(node.id)}</strong>
          <small>New AI step</small>
        </span>
      </summary>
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
    </details>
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
