import { useCallback, useEffect, useState } from 'react'

import { contentText, type NodeRecord } from '../core/audit'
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

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const when = (iso: string) => iso.replace('T', ' ').slice(0, 16)
const short = (id: string) => id.slice(0, 12)

const decisionLabel: Record<DatasetDecision, string> = {
  approve: 'Approved',
  reject: 'Rejected',
  correct: 'Corrected',
}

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
  const [selected, setSelected] = useState('')
  const [examples, setExamples] = useState<DatasetExample[]>([])
  const [versions, setVersions] = useState<DatasetVersion[]>([])
  const [openVersion, setOpenVersion] = useState<number | null>(null)
  const [ratios, setRatios] = useState({ validation: 0, test: 0 })
  const [error, setError] = useState('')

  useEffect(() => {
    if (!visible) return
    fetchDatasets(baseUrl).then(
      (list) => {
        setDatasets(list)
        setSelected((current) => current || list[0]?.id || '')
      },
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
            <label className="flex items-center gap-2 text-sm">
              Dataset
              <select
                value={selected}
                onChange={(e) => {
                  setSelected(e.target.value)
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
            <h2>No datasets yet</h2>
            <p>
              A dataset collects the recorded answers of one AI step, so you can
              review them and use them in an evaluation. Create one from the
              terminal:
            </p>
            <pre>
              wee dataset create &lt;id&gt; --worker &lt;worker@version&gt;
            </pre>
          </div>
        )}
        {selected && (
          <>
            <section aria-label="Examples" className="space-y-3">
              <h2 className="evaluation-section-heading">
                Examples ({examples.length})
              </h2>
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

            <section aria-label="Freeze a version" className="mt-6 space-y-2">
              <h2 className="evaluation-section-heading">Freeze a version</h2>
              <p className="text-sm">
                Approved and corrected examples are frozen; whole groups go to
                one split, newest groups to test, then validation.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                {(['validation', 'test'] as const).map((split) => (
                  <label key={split} className="flex flex-col text-sm">
                    {split === 'test' ? 'Test share' : 'Validation share'}
                    <input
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
                  </label>
                ))}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    void act(() => freezeDataset(baseUrl, selected, ratios))
                  }
                >
                  Freeze version
                </button>
              </div>
            </section>

            <section aria-label="Versions" className="mt-6 space-y-2">
              <h2 className="evaluation-section-heading">Versions</h2>
              {versions.length === 0 && (
                <p className="text-sm">No frozen versions yet.</p>
              )}
              <ul className="space-y-1">
                {versions.map((v) => (
                  <li key={v.version}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setOpenVersion(v.version)}
                    >
                      v{v.version} · {when(v.createdAt)} · {count(v, 'train')}{' '}
                      train · {count(v, 'validation')} validation ·{' '}
                      {count(v, 'test')} test
                    </button>
                  </li>
                ))}
              </ul>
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
      className="rounded border border-neutral-200 p-3"
    >
      <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
        <strong>
          {ex.review ? decisionLabel[ex.review.decision] : 'Not reviewed'}
        </strong>
        <span>Group {ex.group}</span>
        <span>
          {ex.provider}:{ex.model}
        </span>
        {(ex.duplicates?.length ?? 0) > 0 && (
          <span>Seen {ex.duplicates!.length} more times</span>
        )}
        <button
          type="button"
          className="btn"
          onClick={() => void onOpenSourceRun(ex.executionId)}
        >
          Open source run {ex.executionId}
        </button>
      </div>
      {ex.review?.reason && (
        <p className="mb-2 text-sm">Reason: {ex.review.reason}</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">Input</h3>
          {ex.inputHashes.map((h, i) => (
            <ArtifactViewer key={h} record={record(h, ex.inputContent[i])} />
          ))}
        </div>
        <div>
          <h3 className="text-sm font-semibold">Recorded output</h3>
          <ArtifactViewer record={output} />
          {ex.review?.correctedOutputHash && (
            <>
              <h3 className="mt-2 text-sm font-semibold">Corrected output</h3>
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
      <div
        className="mt-2 flex flex-wrap gap-2"
        role="group"
        aria-label="Review"
      >
        <button
          type="button"
          className="btn"
          onClick={() => void onReview('approve')}
        >
          Approve
        </button>
        <button type="button" className="btn" onClick={() => setMode('reject')}>
          Reject
        </button>
        <button type="button" className="btn" onClick={startCorrection}>
          Correct
        </button>
      </div>
      {mode && (
        <div className="mt-2 space-y-2">
          {mode === 'correct' && (
            <label className="flex flex-col text-sm">
              Corrected output
              <textarea
                className="font-mono text-xs"
                rows={8}
                value={corrected}
                onChange={(e) => setCorrected(e.target.value)}
              />
            </label>
          )}
          <label className="flex flex-col text-sm">
            Reason
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void submit()}
            >
              {mode === 'reject' ? 'Save rejection' : 'Save correction'}
            </button>
            <button type="button" className="btn" onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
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
    <div aria-label={`Manifest v${v.version}`} className="mt-3 space-y-2">
      <h3 className="text-sm font-semibold">
        {v.datasetId}@v{v.version} · digest{' '}
        <code title={v.digest}>{short(v.digest)}</code>
      </h3>
      <p className="text-sm">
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
                    className="btn"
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
