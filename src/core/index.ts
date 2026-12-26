import type { Actor, Change, Outcome, Snapshot } from '../shared/changes'
import { readActivity, type ActivityEntry } from './activity'
import { openDatabase } from './database'
import { freeSpaceOf, isAlmostFull } from './diskSpace'
import { Refusal } from './refusal'
import { readSnapshot } from './rows'
import { runAction } from './run'

export { listActions } from './actions'
export { Refusal } from './refusal'

const notOpened = (freeSpace: number) =>
  isAlmostFull(freeSpace)
    ? 'HiggsFlow could not open your data because the disk is almost full. Free some space and start HiggsFlow again.'
    : 'HiggsFlow could not open your data. Nothing was deleted. Try starting HiggsFlow again.'

/** What the core needs from outside. */
export interface CoreOptions {
  now?: () => number
  /** Free bytes on the disk that holds the data folder. */
  freeSpace?: () => Promise<number>
}

/** The only way to read or change the user's data. It knows nothing of Electron, windows or Agents' connections. */
export interface Core {
  /** Never rejects: a refused Action and one that could not be saved both give a sentence for the user. */
  run(actor: Actor, action: string, input: unknown): Promise<Outcome>
  snapshot(): Promise<Snapshot>
  /** Newest first. */
  activity(limit?: number): Promise<ActivityEntry[]>
  /** Calls the listener after each accepted Action, in order. Returns a function that stops it. */
  onChange(listener: (change: Change) => void): () => void
  /** Finishes what was already asked for, then closes the database. */
  close(): Promise<void>
}

/**
 * Opens a data folder, creating what is missing. Only one core may have a folder open.
 * Rejects with a `Refusal`, whose message is a sentence for the user.
 */
export async function openCore(folder: string, options: CoreOptions = {}): Promise<Core> {
  const { now = Date.now, freeSpace = () => freeSpaceOf(folder) } = options
  const database = await openDatabase(folder).catch(async (error: unknown) => {
    if (error instanceof Refusal) throw error
    throw new Refusal(notOpened(await freeSpace().catch(() => Infinity)), { cause: error })
  })
  const listeners = new Set<(change: Change) => void>()

  // One thing at a time, so that listeners hear of changes in the order of their revisions.
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = last.then(work)
    last = done.catch(() => {})
    return done
  }

  function tell(change: Change): void {
    for (const listener of listeners) {
      try {
        listener(change)
      } catch (error) {
        // The change is saved whatever a listener makes of it.
        console.error('A listener failed', error)
      }
    }
  }

  let closed: Promise<void> | undefined
  return {
    run: (actor, action, input) =>
      inTurn(async () => {
        const outcome = await runAction({ database, now, freeSpace }, actor, action, input)
        if (outcome.ok) tell(outcome.change)
        return outcome
      }),
    snapshot: () => inTurn(() => database.transaction(readSnapshot)),
    activity: (limit = 100) => inTurn(() => database.transaction((sql) => readActivity(sql, limit))),
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: () => (closed ??= inTurn(() => database.close())),
  }
}
