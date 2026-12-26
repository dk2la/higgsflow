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
export function notSaved(error: unknown): string {
  if ((error as { code?: unknown } | null)?.code === DISK_FULL) {
    return 'The change was not saved because the disk is full. Free some space and try again.'
  }
  return 'The change was not saved because something went wrong. Try again, and restart HiggsFlow if it keeps happening.'
}
