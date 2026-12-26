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

const DISK_FULL = '53100'

/** What the user is told when saving failed, whatever the cause. */
function notSaved(error: unknown): string {
  if ((error as { code?: unknown } | null)?.code === DISK_FULL) {
    return 'The change was not saved because the disk is full. Free some space and try again.'
  }
  return 'The change was not saved because something went wrong. Try again, and restart HiggsFlow if it keeps happening.'
}

/** What the caller gets when `what` was refused or could not be saved. */
export function failedOutcome(error: unknown, what: string): Extract<Outcome, { ok: false }> {
  if (error instanceof Refusal) return { ok: false, reason: error.message, ...(error.reasons && { reasons: error.reasons }) }
  console.error(`Not saved: ${what}`, error)
  return { ok: false, reason: notSaved(error) }
}
