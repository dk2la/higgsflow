import type { Rows } from './changes'
import { sumOfCredits } from './credits'

/** So that a slip while typing does not give away everything. */
export const MOST_CREDITS = 1_000_000
export const TOO_MANY = `A budget can have at most ${MOST_CREDITS.toLocaleString('en-US')} credits.`

/** What the user lets Agents spend in one Project without asking. */
export interface Budget {
  /** Another one each time the user sets it, so that no Run from before lowers it or gives Credits back to it. */
  id: string
  /** How many it had when it was set. What is left of them is worked out from the Runs, with `leftOf`. */
  credits: number
}

type Run = Pick<Rows['runs'], 'id' | 'state' | 'credits' | 'budgetId'>
type Job = Pick<Rows['jobs'], 'runId' | 'state' | 'sentAt'>

/** Whether it was sent, or still may be. What nobody can know about, such as an unclear one, was sent. */
const counts = (run: Run, job: Job): boolean => job.sentAt !== null || (run.state === 'running' && job.state === 'waiting')

/**
 * The Credits that are left of the Budget of a Project, or `null` if it has none. Each Run that was taken from it counts with what was
 * agreed when it started, except for the Jobs that were never sent and never will be.
 */
export function leftOf({ budget }: Pick<Rows['projects'], 'budget'>, runs: Run[], jobs: Job[]): number | null {
  if (!budget) return null
  const own = new Map(runs.flatMap((run) => (run.budgetId === budget.id ? [[run.id, run] as const] : [])))
  const taken = jobs.map((job) => {
    const run = own.get(job.runId)
    return run && counts(run, job) ? run.credits : 0
  })
  return sumOfCredits([budget.credits, -sumOfCredits(taken)])
}
