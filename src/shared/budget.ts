import type { JobState, Rows } from './changes'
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

type Run = Pick<Rows['runs'], 'id' | 'credits' | 'budgetId'>
type Job = Pick<Rows['jobs'], 'runId' | 'state' | 'higgsfieldId'>

/**
 * Whether a Job counts although Higgsfield gave no id for it. One that is still going to be sent does, or an Agent could spend the
 * same Credits twice meanwhile, and so does one that Higgsfield may have taken. One that failed without an id was never sent, or was
 * refused.
 */
const COUNTS_WITHOUT_ID: Record<JobState, boolean> = {
  waiting: true, uploading: true, sending: true, accepted: true, arrived: true, unclear: true, unrecognised: true,
  failed: false,
}
/** What Higgsfield took counts, whatever became of it. */
const counts = ({ state, higgsfieldId }: Job): boolean => higgsfieldId !== null || COUNTS_WITHOUT_ID[state]

/**
 * The Credits that are left of the Budget of a Project, or `null` if it has none. Each Run that was taken from it counts with what was
 * agreed when it started, except for the Jobs that Higgsfield surely never took and never will.
 */
export function leftOf({ budget }: Pick<Rows['projects'], 'budget'>, runs: Run[], jobs: Job[]): number | null {
  if (!budget) return null
  const own = new Map(runs.flatMap((run) => (run.budgetId === budget.id ? [[run.id, run] as const] : [])))
  const taken = jobs.map((job) => {
    const run = own.get(job.runId)
    return run && counts(job) ? run.credits : 0
  })
  return sumOfCredits([budget.credits, -sumOfCredits(taken)])
}
