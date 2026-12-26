import type { Transaction } from '@electric-sql/pglite'
import type { Actor, Change, Outcome, Rows, Snapshot } from '../shared/changes'
import { readActivity, type ActivityEntry } from './activity'
import { tidyAfterOpening } from './afterOpening'
import { openDatabase } from './database'
import { freeSpaceOf, isAlmostFull, needSpace } from './diskSpace'
import { endRun, orderOf, receiveResult } from './generating'
import { NO_GENERATOR, type Generator } from './generator'
import { ModelNeeded, NO_MODELS, rememberList, rememberModel, type ModelSource } from './models'
import { Pictures } from './pictures'
import { failedOutcome, Refusal } from './refusal'
import { readSnapshot, type RowStore } from './rows'
import { runActions, type Asked, type Attempt } from './run'
import { save, type Entry } from './save'
import { redoNext, undoNext } from './undo'

export { listActions } from './actions'
export type { Generator, Made, Order } from './generator'
export type { ModelSource } from './models'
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
  /** Describes the Models. What it says is remembered, so that the Board also works without it. */
  models?: ModelSource
  generator?: Generator
}

/** The only way to read or change the user's data. It knows nothing of Electron, windows or Agents' connections. */
export interface Core {
  /**
   * Never rejects: a refused Action and one that could not be saved both give a sentence for the user.
   * An Action that has to wait for the description of a Model lets later ones go first.
   */
  run(actor: Actor, action: string, input: unknown): Promise<Outcome>
  /**
   * Does several Actions as one: all of them or none, with one Activity entry. They must concern the same Project.
   * To use in one what another creates, choose its `id` yourself.
   */
  runTogether(actor: Actor, asked: Asked[]): Promise<Outcome>
  /**
   * Takes back the newest change of a Project, or with `null` of the Model groups, whoever made it. Give in `seen` the id
   * of the step the actor means: a newer one by somebody else is then not undone, but named. The result of both this and
   * `redo` is `{ nodeIds }`, the Nodes on the Board that are different now.
   */
  undo(actor: Actor, projectId: string | null, seen?: number): Promise<Outcome>
  /** Brings back what was undone last, unless something else was done since. */
  redo(actor: Actor, projectId: string | null): Promise<Outcome>
  snapshot(): Promise<Snapshot>
  /** The data URL of a picture, by the `pictureId` of a Result. It never changes. */
  picture(id: string): Promise<string | null>
  /** Remembers the Project the user is looking at, for the next start. Not an Action: it changes nothing in the Project. */
  useProject(id: string): Promise<void>
  /** Reads the list of Models and the descriptions of those in use again. False if Higgsfield did not answer. */
  refreshModels(): Promise<boolean>
  /** Newest first. */
  activity(limit?: number): Promise<ActivityEntry[]>
  /** Calls the listener after each accepted Action and everything else that is saved, in order. Returns a function that stops it. */
  onChange(listener: (change: Change) => void): () => void
  /** Finishes what was already asked for, then closes the database. Does not wait for Results. */
  close(): Promise<void>
}

/**
 * Opens a data folder, creating what is missing. Only one core may have a folder open.
 * Rejects with a `Refusal`, whose message is a sentence for the user.
 */
export async function openCore(folder: string, options: CoreOptions = {}): Promise<Core> {
  const { now = Date.now, freeSpace = () => freeSpaceOf(folder), models = NO_MODELS, generator = NO_GENERATOR } = options
  const open = async () => {
    const opened = await openDatabase(folder)
    try {
      await tidyAfterOpening(opened)
    } catch (error) {
      await opened.close()
      throw error
    }
    return opened
  }
  const database = await open().catch(async (error: unknown) => {
    if (error instanceof Refusal) throw error
    throw new Refusal(notOpened(await freeSpace().catch(() => Infinity)), { cause: error })
  })
  const surroundings = { database, now, freeSpace, generator }
  const listeners = new Set<(change: Change) => void>()

  // One thing at a time, so that listeners hear of changes in the order of their revisions.
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = last.then(work)
    last = done.catch(() => {})
    return done
  }

  function tell(change: Change): void {
    if (!change.written.length) return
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

  /** Saves what no Action asked for: Results that arrive, and what Higgsfield says about its Models. */
  const saveNews = (actor: Actor | null, work: (rows: RowStore, sql: Transaction) => Promise<Entry & { result: null }>) =>
    inTurn(async () => tell((await save(surroundings, actor, work)).change))
  const aboutModels = (work: (rows: RowStore) => Promise<void>) =>
    saveNews(null, async (rows) => {
      await work(rows)
      return { actions: [], summary: '', result: null }
    })

  const reading = new Map<string, Promise<boolean>>()
  /** Reads a description and remembers it. False if that did not work, which is normal without a connection. */
  function readModel(id: string): Promise<boolean> {
    const already = reading.get(id)
    if (already) return already
    const read = models.get(id)
      .then((model) => aboutModels((rows) => rememberModel(rows, model)))
      .then(() => true, () => false)
      .finally(() => reading.delete(id))
    reading.set(id, read)
    return read
  }

  async function generate(actor: Actor, run: Rows['runs']): Promise<void> {
    try {
      const arrivals = Array.from({ length: run.count }, async () => {
        const made = await generator.make(orderOf(run))
        await saveNews(actor, (rows, sql) => receiveResult(rows, sql, run, made, now()))
      })
      const failures = (await Promise.allSettled(arrivals)).flatMap((each) => (each.status === 'rejected' ? [each.reason as unknown] : []))
      if (closed) return // the next start marks it as interrupted
      for (const failure of failures) console.error('A Result did not arrive', failure)
      await saveNews(actor, (rows) => endRun(rows, run, failures.length ? 'failed' : 'done'))
    } catch (error) {
      if (!closed) console.error('The end of a Run was not saved', error)
    }
  }

  async function runTogether(actor: Actor, asked: Asked[]): Promise<Outcome> {
    const unavailable = new Set<string>()
    const attempt = async (): Promise<Attempt> => {
      const done = await runActions(surroundings, actor, asked, unavailable)
      if (done.outcome.ok) tell(done.outcome.change)
      return done
    }
    for (;;) {
      try {
        const { outcome, wanted } = await inTurn(attempt)
        for (const id of wanted) void readModel(id)
        for (const { table, row } of outcome.ok ? outcome.change.written : []) {
          if (table === 'runs' && row?.state === 'running') void generate(actor, row)
        }
        return outcome
      } catch (error) {
        if (!(error instanceof ModelNeeded)) throw error
        await readModel(error.id)
        // If it is still not known, the Action has to do without.
        unavailable.add(error.id)
      }
    }
  }

  const step = (what: string, work: () => ReturnType<typeof redoNext>): Promise<Outcome> =>
    inTurn(async () => {
      try {
        const { change, result } = await work()
        tell(change)
        return { ok: true, change, result }
      } catch (error) {
        return failedOutcome(error, what)
      }
    })

  return {
    async run(actor, action, input) {
      const outcome = await runTogether(actor, [{ action, input }])
      return outcome.ok ? { ...outcome, result: (outcome.result as unknown[])[0] } : outcome
    },
    runTogether,
    undo: (actor, projectId, seen) => step('undo', () => undoNext(surroundings, actor, projectId, seen)),
    redo: (actor, projectId) => step('redo', () => redoNext(surroundings, actor, projectId)),
    snapshot: () => inTurn(() => database.transaction(readSnapshot)),
    picture: (id) => inTurn(() => database.transaction((sql) => new Pictures(sql).get(id))),
    useProject: (id) => inTurn(async () => {
      needSpace(await freeSpace())
      await database.query('UPDATE app_state SET last_project_id = id FROM projects WHERE id = $1', [id])
    }),
    async refreshModels() {
      try {
        const list = await models.list()
        await aboutModels((rows) => rememberList(rows, list))
      } catch {
        return false
      }
      const { rows } = await inTurn(() => database.query<{ id: string }>('SELECT DISTINCT model_id AS id FROM nodes WHERE model_id IS NOT NULL'))
      await Promise.all(rows.map(({ id }) => readModel(id)))
      return true
    },
    activity: (limit = 100) => inTurn(() => database.transaction((sql) => readActivity(sql, limit))),
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: () => (closed ??= inTurn(() => database.close())),
  }
}
