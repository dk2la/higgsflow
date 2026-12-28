import type { Outcome } from '../shared/changes'

/** Thrown when an Action may not be done. Its message is a sentence the user understands. */
export class Refusal extends Error {
  /** The sentences one by one, when there are several. */
  readonly reasons?: string[]

  constructor(reason: string | string[], options?: ErrorOptions) {
    super(Array.isArray(reason) ? reason.join(' ') : reason, options)
    if (Array.isArray(reason)) this.reasons = reason
  }
}

/** Said by the database and by the file system. */
export const diskIsFull = (error: unknown): boolean => ['53100', 'ENOSPC'].includes(String((error as { code?: unknown } | null)?.code))

/** What the user is told when saving failed, whatever the cause. */
function notSaved(error: unknown): string {
  if (diskIsFull(error)) {
    return 'The change was not saved because the disk is full. Free some space and try again.'
  }
  return 'The change was not saved because something went wrong. Try again, and restart HiggsFlow if it keeps happening.'
}

/** What the caller gets when `what` was refused or could not be saved. */
export function failedOutcome(error: unknown, what: string, refusedAt?: number): Extract<Outcome, { ok: false }> {
  const which = refusedAt === undefined ? {} : { refusedAt }
  if (error instanceof Refusal) return { ok: false, reason: error.message, ...(error.reasons && { reasons: error.reasons }), ...which }
  console.error(`Not saved: ${what}`, error)
  return { ok: false, reason: notSaved(error), ...which }
}
