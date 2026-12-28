import type { HiggsfieldProblem } from './higgsfield'

/** A Job that Higgsfield has and that may be an unclear one. The user knows it by its picture and its time. */
export interface FoundJob {
  /** Higgsfield's id for it. */
  id: string
  madeAt: number
  /** `ended`: without a Result. */
  state: 'goes on' | 'finished' | 'ended'
  /** Whether `foundUrl` has a picture of it. */
  hasPicture: boolean
  /** The unclear Job it would be: of several, the one that was sent closest to it. */
  jobId: string
}

/** What was found, or why nobody could look, as for a `Price`. That nothing was found is no proof that nothing was made. */
export type FoundJobs = {
  jobs: FoundJob[]
  /** Whether what Higgsfield names goes back to when the Jobs were sent. */
  reachesBack: boolean
  /** See `RecentJobs`. */
  workspace?: string
} | { unknown: string; problem?: HiggsfieldProblem['kind'] }
