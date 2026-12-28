import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Transaction } from '@electric-sql/pglite'
import type { Actor, Change, Outcome, Rows, Snapshot } from '../shared/changes'
import { StageAgain, type Staging } from './actions/action'
import { readActivity, type ActivityEntry } from './activity'
import { Backups, CannotOpen, NoRoom } from './backups'
import { newestThatOpens, openDatabase, restore, UpgradeFailed } from './database'
import { finishDeletions } from './deleting'
import { freeSpaceOf, isAlmostFull, needSpace } from './diskSpace'
import { Files, folderOf } from './files'
import { endRun, orderOf, receiveResult } from './generating'
import { NO_GENERATOR, type Generator } from './generator'
import { ModelNeeded, ModelReader, NO_MODELS, rememberList, rememberModel, type ModelSource } from './models'
import { movePictures } from './oldPictures'
import { importPrototype, isImported, notImported } from './prototype'
import { failedOutcome, Refusal } from './refusal'
import { readSnapshot, RowStore } from './rows'
import { prepare, runActions, type Asked, type Attempt, type Prepared } from './run'
import { save, type Entry } from './save'
import { DoesNotFit, passOver, redoNext, undoNext } from './undo'
import { NO_VOICES, rememberVoices, type VoiceSource } from './voices'

export { listActions } from './actions'
export { checkInput } from './actions/action'
export { CannotOpen } from './backups'
export { PROJECT_FILE_EXTENSION, projectFileName } from './projectFile'
export type { Generator, Made, Order } from './generator'
export type { ModelSource } from './models'
export type { ListedVoice, VoiceSource } from './voices'
export { Refusal } from './refusal'

const HOUR = 60 * 60 * 1000
const NO_ROOM = 'HiggsFlow could not open your data because the disk is almost full. Free some space and start HiggsFlow again.'
/** How often an Action is prepared again because something changed meanwhile. */
const TRIES = 5
/** How long until the end of a Run that could not be saved is saved again. */
const SAVE_AGAIN_MS = 3000

/** What the core needs from outside. */
export interface CoreOptions {
  now?: () => number
  /** Where every Project gets a folder for its files. Left out, it is inside the data folder, away from the user's own. */
  filesFolder?: string
  /** Free bytes on the disk that holds this folder: the data folder, the one for files, or one the user chose. */
  freeSpace?: (folder: string) => Promise<number>
  /**
   * Moves a file or folder to the system Trash. Left out, no Project can be deleted: nothing may get into the Trash of the user
   * by oversight.
   */
  moveToTrash?: (path: string) => Promise<void>
  /** Describes the Models. What it says is remembered, so that the Board also works without it. */
  models?: ModelSource
  /** Lists the voices. They are remembered too. */
  voices?: VoiceSource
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
   * `redo` is `{ nodeIds }`, the Nodes on the Board that are different now. A step that does not fit what is there now is
   * refused and then passed over, so that the next call goes on with the one after it.
   */
  undo(actor: Actor, projectId: string | null, seen?: number): Promise<Outcome>
  /** Brings back what was undone last, unless something else was done since. */
  redo(actor: Actor, projectId: string | null): Promise<Outcome>
  snapshot(): Promise<Snapshot>
  /** Where the file of a Result is on the disk. `null` if it has none, or it is missing or outside the folder of its Project. */
  fileOf(resultId: string): Promise<string | null>
  /** The address of an example of a voice on the web. `null` if Higgsfield has none. */
  exampleOf(voiceId: string): Promise<string | null>
  /** Where the files of a Project are. `null` until it has any, and when the folder is gone. */
  folderOf(projectId: string): Promise<string | null>
  /** The ids of the Results of a Project whose files are not there. Nothing tells when that changes: ask again. */
  missingFiles(projectId: string): Promise<string[]>
  /** Remembers the Project the user is looking at, for the next start. Not an Action: it changes nothing in the Project. */
  useProject(id: string): Promise<void>
  /** Reads the list of Models and the descriptions of those in use again. False if Higgsfield did not answer. */
  refreshModels(): Promise<boolean>
  /** Reads the list of voices again. False if Higgsfield did not answer. Asked for twice at once, it is read once. */
  refreshVoices(): Promise<boolean>
  /**
   * Brings in what the user made in the prototype: `stored` is the text it kept in the browser storage. Once only, whatever
   * became of it since. Listeners hear of its Results before these have files, so take a snapshot afterwards. Never rejects: gives a sentence for the user if it did not work, else `null`.
   */
  importPrototype(stored: string): Promise<string | null>
  /** Newest first. */
  activity(limit?: number): Promise<ActivityEntry[]>
  /** Calls the listener after each accepted Action and everything else that is saved, in order. Returns a function that stops it. */
  onChange(listener: (change: Change) => void): () => void
  /**
   * Finishes what was already asked for and a backup that is being made, then closes the database. Does not wait for
   * Results or descriptions of Models, and stops exports and imports. An Action that needs such a description does without
   * it if it can, and is refused otherwise.
   */
  close(): Promise<void>
}

/** Finds out what to tell and offer the user when the data did not open. Changes nothing. */
async function whyNotOpened(folder: string, backups: Backups, freeSpace: () => Promise<number>, error: unknown): Promise<Refusal> {
  if (error instanceof Refusal) return error
  // The data may be fine, so nothing is offered in its place.
  if (error instanceof NoRoom || isAlmostFull(await freeSpace().catch(() => Infinity))) return new Refusal(NO_ROOM, { cause: error })
  let backup: number | null
  try {
    backup = await newestThatOpens(folder, backups)
  } catch (problem) {
    if (problem instanceof NoRoom) return new Refusal(NO_ROOM, { cause: error })
    console.error('The backups could not be read', problem)
    backup = null
  }
  const reason = backup !== null
    ? 'HiggsFlow could not open your data.'
    : error instanceof UpgradeFailed
      ? 'HiggsFlow could not bring your data up to date. Nothing was changed: the version you used before still opens it.'
      : `HiggsFlow could not open your data, and it has no backup that opens. Nothing was deleted. The data is in ${join(folder, 'database')}.`
  return new CannotOpen(reason, backup, { cause: error })
}

/**
 * Puts a backup in the place of data that does not open, which stays beside it under another name. Call it only when the
 * user agreed, with the time from `CannotOpen` and with no core open on the folder. Rejects with a `Refusal`.
 */
export async function restoreBackup(folder: string, at: number, options: Pick<CoreOptions, 'now' | 'freeSpace'> = {}): Promise<void> {
  const { now = Date.now, freeSpace = freeSpaceOf } = options
  await restore(folder, new Backups(folder, () => freeSpace(folder)), at, now()).catch((error: unknown) => {
    throw new Refusal(error instanceof NoRoom
      ? 'The backup was not restored because the disk is almost full. Free some space and try again.'
      : 'This backup cannot be opened. Nothing was changed.', { cause: error })
  })
}

/**
 * Opens a data folder, creating what is missing. Only one core may have a folder open.
 * Rejects with a `Refusal`, whose message is a sentence for the user; with a `CannotOpen` when a backup may help.
 */
export async function openCore(folder: string, options: CoreOptions = {}): Promise<Core> {
  const { now = Date.now, freeSpace: freeSpaceAt = freeSpaceOf, models = NO_MODELS, voices = NO_VOICES, generator = NO_GENERATOR } = options
  const { moveToTrash = () => Promise.reject(new Error('This core was given no Trash')) } = options
  const freeSpace = () => freeSpaceAt(folder)
  const backups = new Backups(folder, freeSpace)
  const files = new Files(options.filesFolder ?? join(folder, 'files'))
  const { database, backedUp } = await openDatabase(folder, backups, now).catch(async (error: unknown) => {
    throw await whyNotOpened(folder, backups, freeSpace, error)
  })
  const halfDeleted = new Map<string, string>()
  // Before anybody can change the Project again, and before the backup at start.
  await finishDeletions({ database, now, freeSpace, files, halfDeleted })
    .catch((error: unknown) => console.error('A Project was not deleted completely. The next start tries again', error))
  try {
    await files.tidy()
    needSpace(await freeSpace())
    // Also after an old backup was restored, which still holds them.
    await movePictures(database, files)
  } catch (error) {
    // The Board works without them, and the next start tries again.
    console.error('Not all pictures were moved into files', error)
  }
  const surroundings = { database, now, freeSpace, generator, files, halfDeleted }
  const listeners = new Set<(change: Change) => void>()

  // One thing at a time, so that listeners hear of changes in the order of their revisions.
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = last.then(work)
    last = done.catch(() => {})
    return done
  }

  let closed: Promise<void> | undefined

  let lastBackup = now()
  let backingUp: Promise<void> = Promise.resolve()
  /** One after another. Actions go on meanwhile, except for a moment in which nothing may change. */
  function backUp(work: (at: number) => Promise<unknown>): void {
    const at = (lastBackup = now())
    backingUp = backingUp.then(() => work(at)).then(() => backups.removeOld())
      .catch((error: unknown) => console.error('No backup was made', error))
  }
  const backUpDuringWork = () => backUp(async (at) => {
    await backups.prepare()
    await inTurn(() => backups.make(at))
  })

  function tell(change: Change): void {
    if (!change.written.length && !change.steps) return
    if (!closed && Math.abs(now() - lastBackup) >= HOUR) backUpDuringWork()
    for (const listener of listeners) {
      try {
        listener(change)
      } catch (error) {
        // The change is saved whatever a listener makes of it.
        console.error('A listener failed', error)
      }
    }
  }

  const closing = new AbortController()
  const stopped = new Promise<void>((resolve) => { closing.signal.addEventListener('abort', () => resolve(), { once: true }) })
  /** What was asked for and has no answer yet. */
  const working = new Set<Promise<unknown>>()
  const staging: Omit<Staging, 'actor'> = {
    files, freeSpaceAt, moveToTrash, halfDeleted, signal: closing.signal,
    read: (work) => inTurn(() => database.transaction((sql) => work(new RowStore(sql), sql))),
    write: (work) => inTurn(async () => {
      needSpace(await freeSpace())
      return database.transaction((sql) => work(new RowStore(sql), sql))
    }),
  }

  /** Saves what no Action asked for: Results that arrive, and what Higgsfield says about its Models and voices. */
  const saveNews = (actor: Actor | null, work: (rows: RowStore, sql: Transaction) => Promise<Entry & { result: null }>) =>
    inTurn(async () => tell((await save(surroundings, actor, work)).change))
  const aboutHiggsfield = (work: (rows: RowStore) => Promise<void>) =>
    saveNews(null, async (rows) => {
      await work(rows)
      return { actions: [], summary: '', result: null }
    })

  const reader = new ModelReader(async (id) => {
    const model = await models.get(id)
    await aboutHiggsfield((rows) => rememberModel(rows, model))
  })

  let readingVoices: Promise<boolean> | undefined
  async function readVoices(): Promise<boolean> {
    try {
      const list = await voices()
      await aboutHiggsfield((rows) => rememberVoices(rows, list))
      return true
    } catch {
      return false
    } finally {
      readingVoices = undefined
    }
  }

  /** Until the end of a Run is saved, its Node cannot generate again. So this goes on until it works or the app quits. */
  async function saveEnd(actor: Actor, run: Rows['runs'], state: 'done' | 'failed'): Promise<void> {
    let isSaid = false
    while (!closed) {
      try {
        return await saveNews(actor, (rows) => endRun(rows, run, state))
      } catch (error) {
        if (!closed && !isSaid) console.error('The end of a Run was not saved. It is tried again', error)
        isSaid = true
        await wait(SAVE_AGAIN_MS, undefined, { signal: closing.signal }).catch(() => {})
      }
    }
  }

  async function generate(actor: Actor, run: Rows['runs']): Promise<void> {
    const arrivals = Array.from({ length: run.count }, async () => {
      const made = await generator.make(orderOf(run))
      const staged = made.src === null ? [] : [await files.stageDataUrl(made.src)]
      try {
        await saveNews(actor, (rows, sql) => {
          const place = staged[0] ? () => files.place(sql, staged[0]!, run.projectId, run) : null
          return receiveResult(rows, run, made.seed, place, now())
        })
      } catch (error) {
        await files.takeBack(staged)
        throw error
      } finally {
        await files.discard(staged)
      }
    })
    const failures = (await Promise.allSettled(arrivals)).flatMap((each) => (each.status === 'rejected' ? [each.reason as unknown] : []))
    if (closed) return // the next start marks it as interrupted
    for (const failure of failures) console.error('A Result did not arrive', failure)
    await saveEnd(actor, run, failures.length ? 'failed' : 'done')
  }

  function runTogether(actor: Actor, asked: Asked[]): Promise<Outcome> {
    const work = runUntilDone(actor, asked)
    working.add(work)
    return work.finally(() => working.delete(work))
  }

  async function runUntilDone(actor: Actor, asked: Asked[]): Promise<Outcome> {
    for (let tries = 1; ; tries++) {
      const prepared = await prepare({ ...staging, actor }, asked)
      if ('refused' in prepared) return prepared.refused
      let outcome: Outcome | undefined
      try {
        outcome = await attemptTogether(actor, prepared)
        if (outcome.ok) return outcome
      } catch (error) {
        if (!(error instanceof StageAgain)) throw error
        if (closed || tries === TRIES) outcome = failedOutcome(error, asked.map(({ action }) => action).join(', '))
      } finally {
        await files.discard(prepared.flatMap(({ staged }) => staged))
      }
      // When the app quits, the next start cleans up.
      if (!closed) for (const { cancel } of prepared) {
        const reason = await cancel?.()
        if (reason) return { ok: false, reason }
      }
      if (outcome) return outcome
    }
  }

  async function attemptTogether(actor: Actor, asked: Prepared[]): Promise<Outcome> {
    const unavailable = new Set<string>()
    const attempt = async (): Promise<Attempt> => {
      const done = await runActions(surroundings, actor, asked, unavailable)
      if (done.outcome.ok) tell(done.outcome.change)
      return done
    }
    for (;;) {
      try {
        const { outcome, wanted } = await inTurn(attempt)
        for (const id of wanted) void reader.read(id)
        for (const { table, row } of outcome.ok ? outcome.change.written : []) {
          if (table === 'runs' && row?.state === 'running') void generate(actor, row)
        }
        return outcome
      } catch (error) {
        if (!(error instanceof ModelNeeded)) throw error
        // Higgsfield may take half a minute, and quitting does not wait for that.
        await Promise.race([reader.read(error.id, true), stopped])
        // If it is still not known, the Action has to do without.
        unavailable.add(error.id)
      }
    }
  }

  // The one made before an upgrade counts as the one at start.
  const atStart = backedUp ? Promise.resolve() : inTurn(() => backups.make(lastBackup))
  backUp(() => atStart)

  const step = (what: 'undo' | 'redo', actor: Actor, work: () => ReturnType<typeof redoNext>): Promise<Outcome> =>
    inTurn(async () => {
      try {
        const { change, result } = await work()
        tell(change)
        return { ok: true, change, result }
      } catch (error) {
        if (error instanceof DoesNotFit) {
          await passOver(surroundings, actor, error).then(tell, (problem: unknown) => console.error('A step was not passed over', problem))
        }
        return failedOutcome(error, what)
      }
    })

  return {
    async run(actor, action, input) {
      const outcome = await runTogether(actor, [{ action, input }])
      return outcome.ok ? { ...outcome, result: (outcome.result as unknown[])[0] } : outcome
    },
    runTogether,
    undo: (actor, projectId, seen) => step('undo', actor, () => undoNext(surroundings, actor, projectId, seen)),
    redo: (actor, projectId) => step('redo', actor, () => redoNext(surroundings, actor, projectId)),
    snapshot: () => inTurn(() => database.transaction(readSnapshot)),
    async fileOf(resultId) {
      const found = await inTurn(() => database.query<{ folder: string | null; file: string | null }>(
        'SELECT folder, file FROM results JOIN projects ON projects.id = project_id WHERE results.id = $1', [resultId],
      ))
      const [result] = found.rows
      return result ? files.find(result.folder, result.file) : null
    },
    async exampleOf(voiceId) {
      const { rows } = await inTurn(() => database.query<{ example: string | null }>('SELECT example FROM voices WHERE id = $1', [voiceId]))
      return rows[0]?.example ?? null
    },
    folderOf: async (projectId) => files.findFolder(await inTurn(() => database.transaction((sql) => folderOf(sql, projectId)))),
    async missingFiles(projectId) {
      const { rows } = await inTurn(() => database.query<Pick<Rows['results'], 'id' | 'kind' | 'file'> & { folder: string | null }>(
        'SELECT results.id, kind, file, folder FROM results JOIN projects ON projects.id = project_id WHERE project_id = $1', [projectId],
      ))
      const missing = await Promise.all(rows.map((result) => files.isMissing(result.folder, result)))
      return rows.flatMap(({ id }, index) => (missing[index] ? [id] : []))
    },
    useProject: (id) => inTurn(async () => {
      needSpace(await freeSpace())
      await database.query('UPDATE app_state SET last_project_id = id FROM projects WHERE id = $1', [id])
    }),
    async refreshModels() {
      try {
        const list = await models.list()
        await aboutHiggsfield((rows) => rememberList(rows, list))
      } catch {
        return false
      }
      const { rows } = await inTurn(() => database.query<{ id: string }>('SELECT DISTINCT model_id AS id FROM nodes WHERE model_id IS NOT NULL'))
      await Promise.all(rows.map(({ id }) => reader.read(id)))
      return true
    },
    refreshVoices: () => (readingVoices ??= readVoices()),
    importPrototype: (stored) => inTurn(async () => {
      try {
        if (await isImported(database)) return null
        tell((await save(surroundings, null, (rows, sql) => importPrototype(rows, sql, stored))).change)
        // The rest is saved already, so this may fail: the next start goes on with it.
        await movePictures(database, files).catch((error: unknown) => console.error('Not all pictures were moved into files', error))
        return null
      } catch (error) {
        if (!(error instanceof Refusal)) console.error('The prototype was not imported', error)
        return notImported(isAlmostFull(await freeSpace().catch(() => Infinity)))
      }
    }),
    activity: (limit = 100) => inTurn(() => database.transaction((sql) => readActivity(sql, limit))),
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: () => (closed ??= (async () => {
      closing.abort()
      reader.stop()
      // They clean up behind them.
      await Promise.allSettled(working)
      await backingUp
      await inTurn(() => database.close())
    })()),
  }
}
