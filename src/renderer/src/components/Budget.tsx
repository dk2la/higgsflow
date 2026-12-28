import { X } from 'lucide-react'
import { useState } from 'react'
import { leftOf, MOST_CREDITS, TOO_MANY } from '../../../shared/budget'
import { inCreditsLeft } from '../../../shared/credits'
import { act } from '../actions/act'
import { showBudget } from '../actions/projects'
import { useCopy, useProjects } from '../copy'
import { close, Modal } from './Modal'

/** What Agents may still spend in a Project without asking, or `null` if it has no Budget or is not there. */
function useLeft(projectId: string): number | null {
  return useCopy(({ rows }) => {
    const project = rows?.projects.find(({ id }) => id === projectId)
    return rows && project ? leftOf(project, rows.runs, rows.jobs) : null
  })
}

/** What is left of the Budget, for the top of the window. Nothing without one. */
export function BudgetLeft({ id }: { id: string }) {
  const left = useLeft(id)
  if (left === null) return null
  return (
    <button title="What agents may still spend in this project without asking you" onClick={() => showBudget(id)}>
      {left ? `Budget: ${inCreditsLeft(left)} left` : 'Budget used up'}
    </button>
  )
}

/** Why an Agent asks about a Run although there may be a Budget, and the way to change that. */
export function AboutBudget({ projectId, credits }: { projectId: string; credits: number }) {
  const isThere = useProjects().some(({ id }) => id === projectId)
  const left = useLeft(projectId)
  // The Project is only made together with the Run.
  if (!isThere) return null
  const isEnough = left !== null && left > 0 && credits <= left
  return (
    <p className="hint">
      {left !== null && (
        <>{isEnough ? '' : left ? `The budget has only ${inCreditsLeft(left)} left. ` : 'The budget is used up. '}What you approve here does not lower it. </>
      )}
      <button type="button" className="inline" onClick={() => showBudget(projectId)}>{left === null ? 'Give this project a budget…' : 'Change it…'}</button>
    </p>
  )
}

/** Where the user sets the Budget of a Project, changes it and ends it. */
export function BudgetDialog({ id }: { id: string }) {
  const project = useProjects().find((each) => each.id === id)
  const left = useLeft(id)
  /** `null` while the user has not typed one. */
  const [typed, setTyped] = useState<string | null>(null)
  if (!project) return null
  const value = typed ?? (left ? String(left) : '')
  const credits = Number(value)
  const set = (budget: number | null) => { close(); void act('set_budget', { id, credits: budget }) }
  return (
    <Modal label="Budget">
      <header>Budget of “{project.name || 'Untitled project'}”<button className="icon" title="Close" onClick={close}><X /></button></header>
      <form className="budget" onSubmit={(event) => { event.preventDefault(); set(credits) }}>
        <p className="hint">
          Agents ask you before each run. With a budget they generate in this project without asking until it is used up. It does not
          fill up by itself. A run that does not fit still waits for you, and so does deleting the project.
        </p>
        {project.budget && (
          <p className="left">{left ? <><b>{inCreditsLeft(left)}</b> left of {project.budget.credits}</> : <><b>Used up.</b> Agents ask you again.</>}</p>
        )}
        <div className="line">
          <label className="label" htmlFor="budget">{project.budget ? 'From now on agents may spend' : 'Agents may spend'}</label>
          <input id="budget" className="field" type="number" min="0" step="any" autoFocus value={value} onChange={(event) => setTyped(event.target.value)} />
          <span className="label">credits</span>
        </div>
        {credits > MOST_CREDITS && <p className="hint note">{TOO_MANY}</p>}
        <div className="answer">
          {project.budget && <button type="button" className="secondary" onClick={() => set(null)}>End budget</button>}
          <button className="primary" disabled={!(credits >= 0.01) || credits > MOST_CREDITS || credits === left}>{project.budget ? 'Change budget' : 'Set budget'}</button>
        </div>
      </form>
    </Modal>
  )
}
