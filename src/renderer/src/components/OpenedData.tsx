import { useEffect, useState, type ReactNode } from 'react'
import type { DataProblem } from '../../../shared/connection'

const dateOf = (at: number) => new Date(at).toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' })

/** Shows the app, or why the data did not open and what can be done. Nothing is restored before the user presses the button. */
export function OpenedData({ children }: { children: ReactNode }) {
  const [problem, setProblem] = useState<DataProblem | null>(null)
  const [restoring, setRestoring] = useState(false)
  useEffect(() => void window.higgsflow.dataProblem().then(setProblem), [])
  if (!problem) return children

  const restore = async () => {
    setRestoring(true)
    setProblem(await window.higgsflow.restoreBackup())
    setRestoring(false)
  }
  return (
    <div className="data-problem">
      <div className="floating" role="alertdialog" aria-labelledby="data-problem" aria-describedby="data-problem-help">
        <h1 id="data-problem">{problem.backup === null ? 'Your data is not open' : 'Restore a backup?'}</h1>
        <p id="data-problem-help">
          {problem.reason}
          {problem.backup !== null && (
            <> The newest backup that opens is from <strong>{dateOf(problem.backup)}</strong>. Changes made after that are
              not in it. The data that does not open is kept beside it.</>
          )}
        </p>
        <div className="actions">
          <button className="secondary" disabled={restoring} onClick={() => void window.higgsflow.quit()}>Quit</button>
          {problem.backup !== null && (
            <button className="primary" disabled={restoring} onClick={() => void restore()}>
              {restoring ? 'Restoring…' : 'Restore this backup'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
