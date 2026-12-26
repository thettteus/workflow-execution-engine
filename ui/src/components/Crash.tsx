import { Component, type ReactNode } from 'react'

import { CopyButton } from './CopyButton'
import { Icon } from './Icon'

/** Crash takes the place of the app when some part of it cannot be drawn, so a
 *  person reads what happened instead of a blank page (REQ-UI-61). */
export class Crash extends Component<
  { children: ReactNode },
  { problem: string | null }
> {
  state = { problem: null }

  static getDerivedStateFromError(error: unknown) {
    return { problem: error instanceof Error ? error.message : String(error) }
  }

  render() {
    const { problem } = this.state
    if (problem === null) return this.props.children
    return (
      <main className="crash">
        <section className="dataset-empty" role="alert">
          <h1>This page stopped working</h1>
          <p>
            Your saved workflows and recorded runs are safe, and a run in
            progress goes on. Edits you had not saved are lost.
          </p>
          <div className="dataset-command">
            <pre>{problem}</pre>
            <CopyButton text={problem} />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.location.reload()}
          >
            <Icon name="refresh" />
            Reload
          </button>
        </section>
      </main>
    )
  }
}
