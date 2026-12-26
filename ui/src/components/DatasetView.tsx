import { useCallback, useEffect, useState } from 'react'

import { detailOf } from '../browserHistory'
import { contentText, type NodeRecord } from '../core/audit'
import { useKept } from '../kept'
import {
  fetchDatasetExamples,
  fetchDatasets,
  fetchDatasetVersions,
  freezeDataset,
  reviewDatasetExample,
  type Dataset,
  type DatasetDecision,
  type DatasetExample,
  type DatasetVersion,
} from '../liveClient'
import { useLive } from '../liveStore'
import { ArtifactViewer } from './ArtifactViewer'
import { CopyButton } from './CopyButton'
import { message, when } from './eval/shared'
import { Row } from './fields'
import { RunMark } from './RunMark'
import { StepIcon } from './StepIcon'
import { Icon } from './Icon'

const short = (id: string) => id.slice(0, 12)

const decisionLabel: Record<DatasetDecision, string> = {
  approve: 'Approved',
  reject: 'Rejected',
  correct: 'Corrected',
}
const decisionMarks: Record<DatasetDecision, string> = {
  approve: 'succeeded',
  reject: 'failed',
  correct: 'changes',
}

const createCommand = 'wee dataset create <id> --worker <worker@version>'

/** record shows stored content through the run Inspector's ArtifactViewer: a
 *  readable tree for JSON, plain text otherwise. */
function record(hash: string, content: string | null | undefined): NodeRecord {
  const rec: NodeRecord = {
    state: 'succeeded',
    hash,
    content: content ?? undefined,
  }
  try {
    JSON.parse(contentText(rec) ?? '')
    rec.type = 'json'
  } catch {
    // Not JSON: ArtifactViewer shows it as text.
  }
  return rec
}

/** DatasetView is REQ-DATA-10: review a dataset's examples, freeze a version,
 *  and open a version's manifest, with links back to the source runs. */
export function DatasetView({
  visible,
  onOpenSourceRun,
}: {
  visible: boolean
  onOpenSourceRun: (id: string) => Promise<boolean>
}) {
  const baseUrl = useLive((s) => s.serverUrl)
  const [datasets, setDatasets] = useState<Dataset[] | null>(null)
  const [chosen, setChosen] = useKept(detailOf('datasets'), '')
  const selected = (datasets?.find((d) => d.id === chosen) ?? datasets?.[0])?.id ?? ''
  const [examples, setExamples] = useState<DatasetExample[]>([])
  const [versions, setVersions] = useState<DatasetVersion[]>([])
  const [openVersion, setOpenVersion] = useState<number | null>(null)
  const [ratios, setRatios] = useState({ validation: 0, test: 0 })
  const [error, setError] = useState('')

  useEffect(() => {
    if (!visible) return
    fetchDatasets(baseUrl).then(
      setDatasets,
      (e) => setError(message(e)),
    )
  }, [visible, baseUrl])

  const reload = useCallback(() => {
    if (!selected) return Promise.resolve()
    return Promise.all([
      fetchDatasetExamples(baseUrl, selected),
      fetchDatasetVersions(baseUrl, selected),
    ]).then(
      ([ex, vs]) => {
        setExamples(ex)
        setVersions(vs)
      },
      (e) => setError(message(e)),
    )
  }, [baseUrl, selected])

  useEffect(() => {
    void reload()
  }, [reload])

  async function act(run: () => Promise<unknown>) {
    setError('')
    try {
      await run()
      await reload()
      return true
    } catch (e) {
      setError(message(e))
      return false
    }
  }

  const manifest = versions.find((v) => v.version === openVersion)

  return (
    <main
      hidden={!visible}
      className={visible ? 'evaluation-workspace' : 'hidden'}
      aria-label="Datasets"
    >
      <div className="orchestrator-inner evaluation-inner">
        <header
          className="orchestrator-heading"
          aria-labelledby="dataset-title"
        >
          <div>
            <h1 id="dataset-title">Datasets</h1>
            <p>
              Review recorded examples, then freeze them into a version for
              evaluation and training.
            </p>
          </div>
          {datasets && datasets.length > 0 && (
            <label className="dataset-picker">
              Dataset
              <select
                className="workspace-input"
                value={selected}
                onChange={(e) => {
                  setChosen(e.target.value)
                  setOpenVersion(null)
                }}
              >
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.id} · {d.worker}
                  </option>
                ))}
              </select>
            </label>
          )}
        </header>
        {error && (
          <p className="evaluation-error" role="alert">
            {error}
          </p>
        )}
        {datasets && datasets.length === 0 && (
          <div className="dataset-empty">
            <StepIcon name="files" />
            <h2>No datasets yet</h2>
            <p>
              A dataset collects the recorded answers of one AI step, so you can
              review them and use them in an evaluation. Create one from the
              terminal:
            </p>
            <div className="dataset-command">
              <pre>{createCommand}</pre>
              <CopyButton text={createCommand} />
            </div>
          </div>
        )}
        {selected && (
          <>
            <section aria-label="Examples" className="dataset-section">
              <h2>Examples ({examples.length})</h2>
              {examples.map((ex) => (
                <ExampleCard
                  key={ex.id}
                  example={ex}
                  onOpenSourceRun={onOpenSourceRun}
                  onReview={(decision, reason, corrected) =>
                    act(() =>
                      reviewDatasetExample(baseUrl, selected, ex.id, {
                        decision,
                        reason,
                        corrected,
                      }),
                    )
                  }
                />
              ))}
            </section>

            <section aria-label="Freeze a version" className="dataset-section">
              <h2>Freeze a version</h2>
              <p>
                Approved and corrected examples are frozen; whole groups go to
                one split, newest groups to test, then validation.
              </p>
              <div className="dataset-card">
                <div className="rows">
                  {(['validation', 'test'] as const).map((split) => (
                    <Row
                      key={split}
                      label={split === 'test' ? 'Test share' : 'Validation share'}
                    >
                      {(field) => (
                        <input
                          {...field}
                          className="workspace-input"
                          type="number"
                          min={0}
                          max={0.99}
                          step={0.05}
                          value={ratios[split]}
                          onChange={(e) =>
                            setRatios({
                              ...ratios,
                              [split]: Number(e.target.value),
                            })
                          }
                        />
                      )}
                    </Row>
                  ))}
                </div>
                <div className="review-panel-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      void act(() => freezeDataset(baseUrl, selected, ratios))
                    }
                  >
                    <Icon name="lock" />
                    Freeze version
                  </button>
                </div>
              </div>
            </section>

            <section aria-label="Versions" className="dataset-section">
              <h2>Versions</h2>
              {versions.length === 0 ? (
                <p className="token-muted">No frozen versions yet.</p>
              ) : (
                <div className="rows" data-arrows="y">
                  {versions.map((v) => (
                    <button
                      key={v.version}
                      type="button"
                      className="row-link"
                      onClick={() => setOpenVersion(v.version)}
                    >
                      <span className="row-text">
                        <strong>
                          v{v.version} · {when(v.createdAt)}
                        </strong>
                        <small>
                          {count(v, 'train')} train · {count(v, 'validation')}{' '}
                          validation · {count(v, 'test')} test
                        </small>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {manifest && (
                <Manifest
                  version={manifest}
                  onOpenSourceRun={onOpenSourceRun}
                />
              )}
            </section>
          </>
        )}
      </div>
    </main>
  )
}

function count(v: DatasetVersion, split: string) {
  return v.rows.filter((r) => r.split === split).length
}

function ExampleCard({
  example: ex,
  onOpenSourceRun,
  onReview,
}: {
  example: DatasetExample
  onOpenSourceRun: (id: string) => Promise<boolean>
  onReview: (
    decision: DatasetDecision,
    reason?: string,
    corrected?: string,
  ) => Promise<boolean>
}) {
  const [mode, setMode] = useState<'reject' | 'correct' | null>(null)
  const [reason, setReason] = useState('')
  const output = record(ex.outputHash, ex.outputContent)
  const [corrected, setCorrected] = useState('')

  function startCorrection() {
    const text =
      contentText(
        record(ex.outputHash, ex.correctedContent ?? ex.outputContent),
      ) ?? ''
    try {
      setCorrected(JSON.stringify(JSON.parse(text), null, 2))
    } catch {
      setCorrected(text)
    }
    setMode('correct')
  }

  async function submit() {
    if (!mode) return
    if (
      await onReview(mode, reason, mode === 'correct' ? corrected : undefined)
    ) {
      setMode(null)
      setReason('')
    }
  }

  return (
    <article
      aria-label={`Example ${short(ex.id)}`}
      className="dataset-card"
    >
      <header>
        <RunMark state={ex.review ? decisionMarks[ex.review.decision] : 'paused'} />
        <div className="row-text">
          <strong>
            {ex.review ? decisionLabel[ex.review.decision] : 'Not reviewed'}
          </strong>
          <span className="dataset-facts">
            <span>Group {ex.group}</span>
            <span>
              {ex.provider}:{ex.model}
            </span>
            {(ex.duplicates?.length ?? 0) > 0 && (
              <span>Seen {ex.duplicates!.length} more times</span>
            )}
          </span>
        </div>
        <button
          type="button"
          className="text-button"
          onClick={() => void onOpenSourceRun(ex.executionId)}
        >
          Open source run {ex.executionId}
        </button>
      </header>
      {ex.review?.reason && <p>Reason: {ex.review.reason}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <h3>Input</h3>
          {ex.inputHashes.map((h, i) => (
            <ArtifactViewer key={h} record={record(h, ex.inputContent[i])} />
          ))}
        </div>
        <div>
          <h3>Recorded output</h3>
          <ArtifactViewer record={output} />
          {ex.review?.correctedOutputHash && (
            <>
              <h3 className="mt-3">Corrected output</h3>
              <ArtifactViewer
                record={record(
                  ex.review.correctedOutputHash,
                  ex.correctedContent,
                )}
              />
            </>
          )}
        </div>
      </div>
      {mode ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {mode === 'correct' && (
            <label>
              Corrected output
              <textarea
                className="workspace-input font-mono"
                rows={8}
                value={corrected}
                onChange={(e) => setCorrected(e.target.value)}
              />
            </label>
          )}
          <label>
            Reason
            <input
              className="workspace-input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className="review-panel-actions">
            <button type="button" className="btn" onClick={() => setMode(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              <Icon name="save" />
              {mode === 'reject' ? 'Save rejection' : 'Save correction'}
            </button>
          </div>
        </form>
      ) : (
        <div className="review-panel-actions" role="group" aria-label="Review">
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => setMode('reject')}
          >
            <Icon name="close" />
            Reject
          </button>
          <button type="button" className="btn" onClick={startCorrection}>
            <Icon name="edit" />
            Correct
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void onReview('approve')}
          >
            <Icon name="check" />
            Approve
          </button>
        </div>
      )}
    </article>
  )
}

function Manifest({
  version: v,
  onOpenSourceRun,
}: {
  version: DatasetVersion
  onOpenSourceRun: (id: string) => Promise<boolean>
}) {
  return (
    <div aria-label={`Manifest v${v.version}`} className="dataset-card">
      <h3>
        {v.datasetId}@v{v.version} · digest{' '}
        <code title={v.digest}>{short(v.digest)}</code>
      </h3>
      <p>
        Left out: {v.excluded.rejected} rejected, {v.excluded.unreviewed} not
        reviewed.{' '}
        {v.duplicates.length > 0 &&
          `${v.duplicates.length} examples had repeated inputs.`}
      </p>
      <div className="evaluation-table-frame">
        <table className="evaluation-table">
          <thead>
            <tr>
              <th>Example</th>
              <th>Split</th>
              <th>Group</th>
              <th>Review</th>
              <th>Model</th>
              <th>Source run</th>
            </tr>
          </thead>
          <tbody>
            {v.rows.map((r) => (
              <tr key={r.exampleId}>
                <td>
                  <code title={r.exampleId}>{short(r.exampleId)}</code>
                </td>
                <td>{r.split}</td>
                <td>{r.group}</td>
                <td>{decisionLabel[r.reviewDecision]}</td>
                <td>
                  {r.provider}:{r.model}
                </td>
                <td>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void onOpenSourceRun(r.executionId)}
                  >
                    {r.executionId}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
