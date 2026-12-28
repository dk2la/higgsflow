import type { Outcome } from '../shared/changes'
import { noteError } from '../shared/errorNotes'
import type { HiggsfieldProblem } from '../shared/higgsfield'
import type { ActionName } from './actions'

/** Thrown when an Action may not be done. Its message is a sentence the user understands. */
export class Refusal extends Error {
  /** The sentences one by one, when there are several. */
  readonly reasons?: string[]
  /** How things stand with Higgsfield, when that is the reason. The user can put it right and try again. */
  readonly problem?: HiggsfieldProblem['kind']
  /** What an Agent is told in place of the message, when that has something in it that only the user may know. */
  readonly toAgents?: string

  constructor(
    reason: string | string[],
    { problem, toAgents, ...options }: ErrorOptions & { problem?: HiggsfieldProblem['kind'] | undefined; toAgents?: string } = {},
  ) {
    super(Array.isArray(reason) ? reason.join(' ') : reason, options)
    if (Array.isArray(reason)) this.reasons = reason
    if (problem) this.problem = problem
    if (toAgents) this.toAgents = toAgents
  }
}

/** Said by the database and by the file system. */
export const diskIsFull = (error: unknown): boolean => ['53100', 'ENOSPC'].includes(String((error as { code?: unknown } | null)?.code))

/** What the user is told when something was refused or could not be saved, whatever the cause. */
export function reasonOf(error: unknown): string {
  if (error instanceof Refusal) return error.message
  if (diskIsFull(error)) {
    return 'The change was not saved because the disk is full. Free some space and try again.'
  }
  return 'The change was not saved because something went wrong. Try again, and restart HiggsFlow if it keeps happening.'
}

/** False if it is only up to the user or an Agent to do something else. */
const somethingBroke = (error: unknown): boolean => !(error instanceof Refusal) || (error.cause != null && somethingBroke(error.cause))

/** What the caller gets when this was refused or could not be saved. Of several Actions the one that failed is given, or the first. */
export function failedOutcome(
  error: unknown, action: ActionName | 'undo' | 'redo' | undefined, refusedAt?: number,
): Extract<Outcome, { ok: false }> {
  if (somethingBroke(error)) noteError('An Action was not done', error, { action })
  const which = refusedAt === undefined ? {} : { refusedAt }
  const { reasons, problem, toAgents } = error instanceof Refusal ? error : {}
  return { ok: false, reason: reasonOf(error), ...(reasons && { reasons }), ...(problem && { problem }), ...(toAgents && { toAgents }), ...which }
}

/** The same without what an Agent may not know. */
export function forAgents(outcome: Outcome): Outcome {
  if (outcome.ok || outcome.toAgents === undefined) return outcome
  const { toAgents: reason, ...others } = outcome
  return { ...others, reason }
}
