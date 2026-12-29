import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Transaction } from '@electric-sql/pglite'
import type { Answered, Approval, ApprovalEnd, ApprovalState } from '../shared/approvals'
import {
  applyChange, madeStep, type ActingAgent, type Actor, type Change, type MissingFiles, type Outcome, type Part, type PartAnswer, type PartOutcome, type Rows, type Snapshot,
} from '../shared/changes'
import { creditsFor, type Price } from '../shared/credits'
import { noteError } from '../shared/errorNotes'
import type { FoundJobs } from '../shared/foundJobs'
import { PROBLEM_NAMES } from '../shared/higgsfield'
import type { Offer, OfferAsked } from '../shared/resultRuns'
import type { Model } from '../shared/types'
import { ONLY_THE_USER, StageAgain, type Staging } from './actions/action'
import { draftRun } from './actions/generate'
import { toTry, waysFor } from './actions/resultRuns'
import { readActivity, readActivityOf, type ActivityEntry } from './activity'
import { acceptedJobs } from './afterOpening'
import { ApprovalNeeded, Approvals } from './approvals'
import { Backups, CannotOpen, NoRoom } from './backups'
import { conversationsIn, type Conversations } from './conversations'
import { flushToDisk, newestThatOpens, openDatabase, restore, UpgradeFailed } from './database'
import { finishDeletions } from './deleting'
import { freeSpaceOf, isAlmostFull, needSpace } from './diskSpace'
import type { Fetch } from './download'
import { FewAtOnce } from './fewAtOnce'
import { fileCalled, Files, folderOf, measureSaved, missingIn } from './files'
import { carryOut, goOn, type Surroundings as ForJobs } from './generating'
import { NO_GENERATOR, orderOf, type Generator } from './generator'
import { KnownFiles } from './knownFiles'
import { KnownModels, ModelNeeded, NO_MODELS, rememberList, rememberModel, type ModelSource } from './models'
import { movePictures } from './oldPictures'
import { NO_PICTURES, type Pictures } from './pictures'
import { Places } from './places'
import { keyOfRun, PlannedRuns, PriceNeeded, Prices, type Questions } from './prices'
import { importPrototype, isImported, notImported } from './prototype'
import { failedOutcome, forAgents, Refusal } from './refusal'
import { readsFrom, readSnapshot, RowStore } from './rows'
import { prepare, runActions, type Asked, type Attempt, type Gate, type Kept, type Prepared } from './run'
import { save, type Entry } from './save'
import { BEFORE_IT_WAS_DONE, refusedByStop, Stops, type Stop } from './stopping'
import { DoesNotFit, passOver, redoNext, redoStep, undoNext, undoStep } from './undo'
import { firstSent, lookAmong } from './unclear'
import { lookAtPart, needUser, NotWhatWasSeen, undoPart } from './undoPart'
import { NO_VOICES, rememberVoices, type VoiceSource } from './voices'

export { listActions, type ActionDescription } from './actions'
export { checkInput } from './actions/action'
export { view3d } from './actions/views'
export { shownEntry, type ActivityEntry } from './activity'
export { CannotOpen } from './backups'
export { PROJECT_FILE_EXTENSION, projectFileName } from './projectFile'
export type { Conversations } from './conversations'
export {
  Unclear, UnknownFile, type FilesOfOrder, type Following, type Generator, type Made, type NamedFile, type Order, type RecentJob, type RecentJobs,
} from './generator'
export type { ModelSource } from './models'
export type { Pictures } from './pictures'
export { Refusal } from './refusal'
export type { ListedVoice, VoiceSource } from './voices'

const HOUR = 60 * 60 * 1000
const NO_ROOM = 'HiggsFlow could not open your data because the disk is almost full. Free some space and start HiggsFlow again.'
/** How often an Action is prepared again because something changed meanwhile. */
const TRIES = 5
/** How long until what became of a Job is saved again, if that did not work. */
const SAVE_AGAIN_MS = 3000
/**
 * How many Jobs are on their way at once. Nobody has said how many Higgsfield takes. After this time in milliseconds one no longer
 * holds up the others.
 */
const JOBS_AT_ONCE = 4
const HOLDS_UP_MS = 15 * 60_000
/** How long quitting waits for Higgsfield to say that it took a Job. Without the answer nobody knows whether it did. */
const TIME_TO_ANSWER_MS = 10_000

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
  /** Fetches the files of Results from the web. Left out, nothing is: no test may reach it by oversight. */
  fetch?: Fetch
  pictures?: Pictures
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
   * What Agents asked for and the user has to decide, or has approved and is being done now, in the order it was asked. An Action
   * of an Agent that spends Credits or deletes a Project gets there in place of being done.
   */
  approvals(): Approval[]
  /** Calls the listener with all of them each time something about them is different. Returns a function that stops it. */
  onApprovals(listener: (approvals: Approval[]) => void): () => void
  /**
   * Does what an Agent asked for, as that Agent, after checking all of it again. If it takes more Credits now, would be made from
   * something else, or would overwrite what was changed since, nothing is done and the user is asked anew. If nothing can be done because of how things stand with
   * Higgsfield, it goes on waiting. Only for the user.
   */
  approve(actor: Actor, id: string): Promise<Answered>
  /** Does nothing of it, and tells the Agent `why`, if the user says so. Only for the user. */
  decline(actor: Actor, id: string, why: string | null): Answered
  /**
   * How it stands with what this Agent asked for, for it alone. If the user was asked anew, that is what it tells of. `null` if
   * nothing is known about it: nothing that waited is kept when the app closes.
   */
  approval(agent: ActingAgent, id: string): ApprovalState | null
  /**
   * Stops an Agent, given by its name: whatever it asks for from now on is refused, what it asked for and is not saved yet is not
   * done, and what waits for the user is declined. Runs that began go on, because their Credits are spent. Holds at once, and
   * answers when nothing of the Agent is being saved any more. Not for Agents, and not saved: see `AgentServer.stop`.
   * With a `message` of the chat it is only about what the Agent does for that one.
   */
  stopAgent(name: string, message?: string): Promise<void>
  /** Does again what this Agent asks for. What was given up when it was stopped stays so. Not for Agents. */
  letAgentContinue(name: string): void
  /** Aborted when this Agent is stopped, with the `Refusal` for it as the reason. For what only reads, which asks nobody else. */
  untilStopped(agent: ActingAgent): AbortSignal
  /**
   * Takes back the newest change of a Project, or with `null` of the Model groups, whoever made it. Give in `seen` the id
   * of the step the actor means: a newer one by somebody else is then not undone, but named. The result of both this and
   * `redo` is a `Turned`, with the Nodes that are different now. A step that does not fit what is there now is
   * refused and then passed over, so that the next call goes on with the one after it. Undoing a part that reached several
   * Projects is one step in all of them.
   */
  undo(actor: Actor, projectId: string | null, seen?: number): Promise<Outcome>
  /** Brings back what was undone last, unless something else was done since. */
  redo(actor: Actor, projectId: string | null): Promise<Outcome>
  /**
   * Takes back this step and never another one: `step` is the `entry` of an `Outcome`, or the id of one in the Activity. Refused
   * with the name of the step that comes first, if there is a newer one, whoever made it. For Agents, which have not seen on the
   * screen what they would undo. Otherwise like `undo`.
   */
  undoStep(actor: Actor, step: number): Promise<Outcome>
  /** Brings back this step and never another one, if it is the one that was undone last. */
  redoStep(actor: Actor, step: number): Promise<Outcome>
  /**
   * What `undoPart` would do now, and what cannot be undone because something was built on it, with the reasons. Changes nothing.
   * Only for the user.
   */
  partToUndo(actor: Actor, part: Part): Promise<PartAnswer>
  /**
   * Undoes single entries of the Activity, all that an Agent did from one on, or all that came from a message of the chat, although
   * other things were done since. Those stay as they are. Give in `seen` what `partToUndo` gave: if something else would be undone by
   * now, nothing is done, and the answer says what. Unlike `undo` it makes an entry of its own, or one in each Project it reaches,
   * which undo takes back as one. Its result is the same. Only for the user.
   */
  undoPart(actor: Actor, part: Part, seen: string): Promise<PartOutcome>
  snapshot(): Promise<Snapshot>
  /** What was said in the chat. Not for Agents. */
  conversations: Conversations
  /**
   * Where the file of a Result is on the disk. `null` if it has none, or it is missing or outside the folder of its Project.
   * For another of its files, give the name by which its files refer to each other, such as "textures/wood.png".
   */
  fileOf(resultId: string, name?: string): Promise<string | null>
  /** The address of an example of a voice on the web. `null` if Higgsfield has none. */
  exampleOf(voiceId: string): Promise<string | null>
  /** Where the files of a Project are. `null` until it has any, and when the folder is gone. */
  folderOf(projectId: string): Promise<string | null>
  /**
   * The Credits that generating on this Node takes, for all its Results together. Not known, too, while something keeps the Node
   * from generating; with `unfinished` also then, if Higgsfield names a price for what is there. Remembered for an hour. Sends and
   * uploads nothing. The Action asks again before it sends anything.
   */
  price(nodeId: string, how?: { unfinished?: boolean }): Promise<Price>
  /**
   * With which Models a Result can be upscaled or loses its background, how large each makes it, and the Credits that takes, or why it cannot be
   * done. Otherwise like `price`.
   */
  offer(asked: OfferAsked): Promise<Offer>
  /**
   * Looks among the newest Jobs the user has on Higgsfield for those that may be the unclear ones of this Run, and gives those closest
   * in time first. Which one it is, only the user can say, with the Action `answer_unclear_job`. Not for Agents: it can show what the
   * user made elsewhere.
   */
  lookForJobs(runId: string): Promise<FoundJobs>
  /** Where a picture of a Job that `lookForJobs` found is on the web. `null` for any other. */
  pictureOfJob(id: string): string | null
  /** Asks for all prices anew from now on, because another workspace pays. */
  forgetPrices(): void
  /** The Results of a Project whose files are not there, or not all of them. Nothing tells when that changes: ask again. */
  missingFiles(projectId: string): Promise<MissingFiles[]>
  /** Remembers the Project the user is looking at, for the next start. Not an Action: it changes nothing in the Project. */
  useProject(id: string): Promise<void>
  /** What a Model takes, read from Higgsfield if that was never done. `null` if it cannot be read, or there is no such Model. */
  describeModel(id: string): Promise<Model | null>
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
  /**
   * One page of what was done in a Project, or with `null` to the Model groups, newest first. For the next page give the id of the
   * last entry as `before`: it stays right when something is done meanwhile.
   */
  activityOf(projectId: string | null, limit: number, before?: number): Promise<ActivityEntry[]>
  /** Calls the listener after each accepted Action and everything else that is saved, in order. Returns a function that stops it. */
  onChange(listener: (change: Change) => void): () => void
  /**
   * For a restart that the user asked for. Resolves once nothing is under way that closing would break off: every Action has its
   * answer, exports and imports among them, and every Job that was being sent was taken by Higgsfield, with its id saved, or has ended.
   * Does not wait for Results, and refuses nothing meanwhile.
   *
   * From now on no other Job is sent, until the restart is `calledOff`. Those that still wait when the core is closed are not sent any
   * more, as after quitting.
   */
  idle(calledOff?: AbortSignal): Promise<void>
  /**
   * Finishes what was already asked for and a backup that is being made, then closes the database. Does not wait for
   * Results, prices or descriptions of Models, and stops exports and imports. An Action that needs such a description does
   * without it if it can, and is refused otherwise. So is one that needs a price. A Job that is being sent gets a few seconds, so
   * that its id is known.
   */
  close(): Promise<void>
}

/** The Runs that Actions just started. */
const runsBegunBy = ({ written }: Change): Rows['runs'][] => written.flatMap(({ table, row }) => (table === 'runs' && row?.state === 'running' ? [row] : []))

const doneBy = (outcome: Extract<Outcome, { ok: true }>): Extract<ApprovalEnd, { state: 'done' }> =>
  ({ state: 'done', results: outcome.result as unknown[], step: madeStep(outcome) })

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
    noteError('The backups could not be read', problem)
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
  const {
    now = Date.now, freeSpace: freeSpaceAt = freeSpaceOf, models = NO_MODELS, voices = NO_VOICES, generator = NO_GENERATOR,
    pictures = NO_PICTURES,
  } = options
  const { moveToTrash = () => Promise.reject(new Error('This core was given no Trash')) } = options
  const freeSpace = () => freeSpaceAt(folder)
  const backups = new Backups(folder, freeSpace)
  const files = new Files(options.filesFolder ?? join(folder, 'files'), {
    fetch: options.fetch ?? (() => Promise.reject(new Error('This core was given no web'))), freeSpaceAt,
  })
  const { database, snapshot: opened, backedUp } = await openDatabase(folder, backups, now).catch(async (error: unknown) => {
    throw await whyNotOpened(folder, backups, freeSpace, error)
  })
  /** Everything the window and Agents see, so that nobody waits for the database. `null` when it has to be read again. */
  let kept: Snapshot | null = opened
  const forget = () => { kept = null }
  const halfDeleted = new Map<string, string>()
  // Before anybody can change the Project again, and before the backup at start.
  await finishDeletions({ database, now, freeSpace, files, halfDeleted }, forget)
    .catch((error: unknown) => noteError('A Project was not deleted completely. The next start tries again', error))
  try {
    await files.tidy()
    needSpace(await freeSpace())
    // Also after an old backup was restored, which still holds them.
    await movePictures(database, files, forget)
  } catch (error) {
    // The Board works without them, and the next start tries again.
    noteError('Not all pictures were moved into files', error)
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

  /** Whoever only looks does not wait for what is being done. */
  const snapshot = async (): Promise<Snapshot> => kept ?? inTurn(async () => (kept ??= await database.transaction(readSnapshot)))
  /** The names of folders, so that a file is found while a backup is made. A Project keeps its own, unless `staging.write` takes it back. */
  const folders = new Map((await database.query<{ id: string; folder: string }>('SELECT id, folder FROM projects WHERE folder IS NOT NULL')).rows
    .map(({ id, folder }) => [id, folder]))
  const folderOfProject = async (id: string) => folders.get(id) ?? inTurn(async () => {
    const folder = await database.transaction((sql) => folderOf(sql, id))
    if (folder) folders.set(id, folder)
    return folder
  })

  let closed: Promise<void> | undefined

  let lastBackup = now()
  let backingUp: Promise<void> = Promise.resolve()
  /** One after another. Actions go on meanwhile, except for a moment in which nothing may change. */
  function backUp(work: (at: number) => Promise<unknown>): void {
    const at = (lastBackup = now())
    backingUp = backingUp.then(() => work(at)).then(() => backups.removeOld())
      .catch((error: unknown) => noteError('No backup was made', error))
  }
  const backUpDuringWork = () => backUp(async (at) => {
    await backups.prepare()
    await inTurn(() => backups.make(at))
  })

  function tell(change: Change): void {
    const { actor, written } = change
    // Only the Activity says who started a Run that goes on after it had ended.
    const goesOn = actor?.kind !== 'agent' && written.some(({ table, id, row }) =>
      table === 'runs' && row?.state === 'running' && kept?.rows.runs.some((run) => run.id === id && run.state !== 'running'))
    kept &&= goesOn ? null : applyChange(kept, change)
    for (const { table, id } of written) if (table === 'projects') folders.delete(id)
    if (!change.written.length && !change.steps) return
    if (!closed && Math.abs(now() - lastBackup) >= HOUR) backUpDuringWork()
    for (const listener of listeners) {
      try {
        listener(change)
      } catch (error) {
        // The change is saved whatever a listener makes of it.
        noteError('A listener failed', error)
      }
    }
  }

  const closing = new AbortController()
  const isClosing = new Promise<void>((resolve) => { closing.signal.addEventListener('abort', () => resolve(), { once: true }) })
  const approvals = new Approvals(now)
  const stops = new Stops()
  /** What was asked for and has no answer yet. */
  const working = new Set<Promise<unknown>>()
  const staging: Omit<Staging, 'actor'> = {
    files, pictures, freeSpaceAt, moveToTrash, halfDeleted, signal: closing.signal,
    read: (work) => inTurn(() => database.transaction((sql) => work(new RowStore(sql), sql))),
    write: (work) => inTurn(async () => {
      needSpace(await freeSpace())
      folders.clear()
      return database.transaction((sql) => work(new RowStore(sql), sql))
    }),
  }

  /** Saves what no Action asked for: what becomes of Jobs, and what Higgsfield says about its Models and voices. */
  const saveNews = <Result>(actor: Actor | null, work: (rows: RowStore, sql: Transaction) => Promise<Entry & { result: Result }>) =>
    inTurn(async () => {
      const { change, result } = await save(surroundings, actor, work)
      tell(change)
      return result
    })
  const aboutHiggsfield = (work: (rows: RowStore) => Promise<void>) =>
    saveNews(null, async (rows) => {
      await work(rows)
      return { actions: [], summary: '', result: null }
    })

  const descriptions = new FewAtOnce<boolean>()
  /** Reads a description and remembers it. False if that did not work, which is normal without a connection. With `first`, an Action waits. */
  const readModel = async (id: string, first = false) =>
    !closed && descriptions.ask(id, () => models.get(id).then((model) => aboutHiggsfield((rows) => rememberModel(rows, model))).then(() => true, () => false), first)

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

  /**
   * Until the end of a Job is saved, its Node cannot generate again, and a Result that is paid for is not there. So this goes on until
   * it works or the app quits.
   */
  const saveUntilDone: ForJobs['saveUntilDone'] = async (actor, work, failed) => {
    let isSaid = false
    do {
      try {
        await saveNews(actor, work)
        return true
      } catch (error) {
        if (!closed && !isSaid) noteError('What became of a Job was not saved. It is tried again', error)
        isSaid = true
        failed?.(error)
        await wait(SAVE_AGAIN_MS, undefined, { signal: closing.signal }).catch(() => {})
      }
    } while (!closed)
    return false
  }

  const knownFiles = new KnownFiles({ generator, files, signal: closing.signal, read: staging.read, write: staging.write })
  const prices = new Prices(generator, now, (order) => knownFiles.known(order))
  /** Where the pictures of the Jobs are that were found while looking for an unclear one. */
  const picturesOfJobs = new Map<string, string>()
  /** Quitting does not wait for it. */
  const untilClosed = (price: Promise<Price>): Promise<Price> =>
    Promise.race([price, isClosing.then(() => ({ unknown: 'HiggsFlow is closing.' }))])

  /** Jobs that are being sent. */
  const beingSent = new Set<Promise<unknown>>()
  /** While the app is about to restart: resolves when that is called off. */
  let calledOff: Promise<void> | null = null
  const forJobs: ForJobs = {
    generator, files, knownFiles, places: new Places(JOBS_AT_ONCE, HOLDS_UP_MS), now, signal: closing.signal, save: saveNews, saveUntilDone,
    price: (order) => untilClosed(prices.now(order)),
    // Not while something else is saved: the database may be moving the files of its log.
    flush: () => inTurn(() => flushToDisk(folder)),
    heldBack: () => calledOff && Promise.race([calledOff, isClosing]),
    beforeQuitting(work) {
      const done = work()
      beingSent.add(done)
      return done.finally(() => beingSent.delete(done))
    },
  }
  const beforeRun: Questions = {
    now,
    price: (order) => untilClosed(prices.now(order)),
    creditsLeft: () => Promise.race([Promise.resolve(generator.creditsLeft?.() ?? null).catch(() => null), isClosing.then(() => null)]),
  }

  /**
   * Does the work again with every description of a Model that it turns out to need, or without the `unavailable` ones. Waits for
   * none of them after a `stop`.
   */
  async function withDescriptions<Result>(work: () => Promise<Result>, unavailable: Set<string>, stop?: Stop): Promise<Result> {
    for (;;) {
      try {
        return await work()
      } catch (error) {
        if (!(error instanceof ModelNeeded)) throw error
        // Higgsfield may take half a minute, and quitting does not wait for that.
        await Promise.race([readModel(error.id, true), isClosing, ...(stop ? [stop.come] : [])])
        // If it is still not known, the work has to do without.
        unavailable.add(error.id)
      }
    }
  }

  /** What closing waits for. */
  function finishing<Result>(work: Promise<Result>): Promise<Result> {
    working.add(work)
    return work.finally(() => working.delete(work))
  }

  async function runTogether(actor: Actor, asked: Asked[]): Promise<Outcome> {
    const kept = asked.map(({ action, input }): Kept => ({ action, input, ids: [] }))
    const stop = stops.of(actor)
    if (actor.kind === 'user') return finishing(runUntilDone(actor, kept, null, stop))
    try {
      const outcome = await finishing(runUntilDone(actor, kept, { approved: null }, stop))
      if (outcome.ok) approvals.settle(actor, runsBegunBy(outcome.change).map(keyOfRun), { ...doneBy(outcome), withinBudget: true })
      return forAgents(outcome)
    } catch (error) {
      if (!(error instanceof ApprovalNeeded)) throw error
      if (stop.signal.aborted) return refusedByStop(stop)
      return { ok: false, reason: 'The user was asked for their Approval. Nothing is done before they answer.', approval: approvals.ask(actor, kept, error.wanted) }
    }
  }

  const notAsked: Answered = { ok: false, reason: 'No Agent waits for this any more.' }

  async function approve(actor: Actor, id: string): Promise<Answered> {
    if (actor.kind !== 'user') return { ok: false, reason: ONLY_THE_USER }
    const request = closed ? null : approvals.approve(id)
    if (!request) return notAsked
    const stop = stops.of(request.agent)
    let outcome: Outcome
    try {
      outcome = await finishing(runUntilDone(request.agent, request.asked, { approved: request.wanted }, stop))
    } catch (error) {
      if (!(error instanceof ApprovalNeeded)) throw error
      if (!stop.signal.aborted) return { ok: false, reason: error.again!, approval: approvals.askAnew(request, error) }
      outcome = refusedByStop(stop)
    }
    if (!outcome.ok && stop.signal.aborted) {
      approvals.finish(request, { state: 'declined', why: BEFORE_IT_WAS_DONE })
      return { ok: false, reason: `${request.agent.name} was stopped before it was done, so nothing was changed.` }
    }
    if (!outcome.ok && outcome.problem) {
      const { reason, problem } = outcome
      return { ok: false, reason, problem, approval: approvals.waitAgain(request, `It was approved, but nothing was done: ${PROBLEM_NAMES[problem]}.`) }
    }
    approvals.finish(request, outcome.ok ? doneBy(outcome) : { state: 'refused', reason: outcome.toAgents ?? outcome.reason })
    return outcome.ok ? { ok: true } : outcome
  }

  /** Rejects only with `ApprovalNeeded`, and only if there is a `gate`. */
  async function runUntilDone(actor: Actor, asked: Kept[], gate: Gate | null, stop: Stop): Promise<Outcome> {
    for (let tries = 1; ; tries++) {
      const signal = AbortSignal.any([closing.signal, stop.signal])
      const prepared = await prepare({ ...staging, actor, signal }, asked, !gate || gate.approved !== null, stop)
      if ('refused' in prepared) return prepared.refused
      let outcome: Outcome | undefined
      try {
        outcome = await attemptTogether(actor, prepared, gate, stop)
        if (outcome.ok) return outcome
      } catch (error) {
        if (!(error instanceof StageAgain)) throw error
        if (closed || tries === TRIES) outcome = failedOutcome(error, prepared[0]?.action.name)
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

  async function attemptTogether(actor: Actor, asked: Prepared[], gate: Gate | null, stop: Stop): Promise<Outcome> {
    const runs = new PlannedRuns(Boolean(gate?.approved))
    const unavailable = new Set<string>()
    const attempt = async (): Promise<Attempt> => {
      // Not earlier, because what comes before may take long. From here on they are done completely.
      if (stop.signal.aborted && !asked.some(({ isDone }) => isDone)) return { outcome: refusedByStop(stop), wanted: [] }
      const done = await runActions(surroundings, actor, asked, runs, unavailable, gate)
      if (done.outcome.ok) tell(done.outcome.change)
      return done
    }
    for (;;) {
      try {
        const { outcome, wanted } = await withDescriptions(() => inTurn(attempt), unavailable, stop)
        for (const id of wanted) void readModel(id)
        if (outcome.ok) {
          sendJobs(actor, outcome.change)
          await goOnWithTaken(outcome.change)
        }
        return outcome
      } catch (error) {
        if (!(error instanceof PriceNeeded)) throw error
        await Promise.race([runs.askPrices(beforeRun), stop.come])
      }
    }
  }

  /** Only those of Runs that just began. Other Actions write Jobs too, which are nobody's to send. */
  function sendJobs(actor: Actor, change: Change): void {
    const begun = new Map(runsBegunBy(change).map((run) => [run.id, run]))
    for (const { table, row } of change.written) {
      const run = table === 'jobs' && row?.state === 'waiting' ? begun.get(row.runId) : undefined
      if (run) void carryOut(forJobs, actor, run, row as Rows['jobs'])
    }
  }

  /** Waits for the Results of the unclear Jobs that the user just recognised. */
  async function goOnWithTaken({ written }: Change): Promise<void> {
    const taken = new Set(written.flatMap(({ table, id, row }) => (table === 'jobs' && row?.state === 'accepted' ? [id] : [])))
    if (!taken.size) return
    try {
      for (const { run, job, actor } of await inTurn(() => database.transaction(acceptedJobs))) if (taken.has(job.id)) void goOn(forJobs, actor, run, job)
    } catch (error) {
      noteError('The app does not wait for a Job that was recognised. The next start does', error)
    }
  }

  for (const { run, job, actor } of await database.transaction(acceptedJobs)) void goOn(forJobs, actor, run, job)

  // The one made before an upgrade counts as the one at start.
  const atStart = backedUp ? Promise.resolve() : inTurn(() => backups.make(lastBackup))
  backUp(() => atStart)

  function step(what: 'undo' | 'redo', actor: Actor, work: () => ReturnType<typeof redoNext>): Promise<Outcome> {
    const stop = stops.of(actor)
    return inTurn(async () => {
      if (stop.signal.aborted) return refusedByStop(stop)
      try {
        const { change, others, result } = await work()
        for (const each of [change, ...others]) tell(each)
        return { ok: true, change, others, result }
      } catch (error) {
        if (error instanceof DoesNotFit) {
          await passOver(surroundings, actor, error).then(tell, (problem: unknown) => noteError('A step was not passed over', problem))
        }
        return failedOutcome(error, what)
      }
    })
  }

  return {
    async run(actor, action, input) {
      const outcome = await runTogether(actor, [{ action, input }])
      return outcome.ok ? { ...outcome, result: (outcome.result as unknown[])[0] } : outcome
    },
    runTogether,
    approvals: () => approvals.open,
    onApprovals: (listener) => approvals.onChange(listener),
    approve,
    decline(actor, id, why) {
      if (actor.kind !== 'user') return { ok: false, reason: ONLY_THE_USER }
      return approvals.decline(id, why) ? { ok: true } : notAsked
    },
    approval: (agent, id) => approvals.find(agent, id),
    async stopAgent(name, message) {
      stops.stop({ kind: 'agent', name, message })
      for (const { id, agent, message: of } of approvals.open) {
        if (agent === name && (message === undefined || message === of)) approvals.decline(id, BEFORE_IT_WAS_DONE)
      }
      // What is being saved just now is saved completely.
      await inTurn(async () => {})
    },
    letAgentContinue: (name) => stops.letContinue(name),
    untilStopped: (agent) => stops.of(agent).signal,
    undo: (actor, projectId, seen) => step('undo', actor, () => undoNext(surroundings, actor, projectId, seen)),
    redo: (actor, projectId) => step('redo', actor, () => redoNext(surroundings, actor, projectId)),
    undoStep: (actor, id) => step('undo', actor, () => undoStep(surroundings, actor, id)),
    redoStep: (actor, id) => step('redo', actor, () => redoStep(surroundings, actor, id)),
    partToUndo: (actor, part) => inTurn(async () => {
      try {
        needUser(actor)
        return { ok: true, part: await database.transaction((sql) => lookAtPart(surroundings, sql, part)) }
      } catch (error) {
        return failedOutcome(error, 'undo')
      }
    }),
    undoPart: (actor, part, seen) => inTurn(async () => {
      try {
        needUser(actor)
        const { change, others, result, entry } = await undoPart(surroundings, actor, part, seen)
        for (const each of [change, ...others]) tell(each)
        return { ok: true, change, others, result, entry }
      } catch (error) {
        return { ...failedOutcome(error, 'undo'), ...(error instanceof NotWhatWasSeen && { part: error.part }) }
      }
    }),
    snapshot,
    conversations: conversationsIn(staging),
    async fileOf(resultId, name) {
      const result = await readsFrom(await snapshot()).get('results', resultId)
      return result ? files.find(await folderOfProject(result.projectId), name === undefined ? result.file : fileCalled(result, name)) : null
    },
    exampleOf: async (voiceId) => (await readsFrom(await snapshot()).get('voices', voiceId))?.example ?? null,
    folderOf: async (projectId) => files.findFolder(await folderOfProject(projectId)),
    async price(nodeId, { unfinished = false } = {}) {
      try {
        const unavailable = new Set<string>()
        const missing = async (result: Rows['results']) => files.missing(await folderOfProject(result.projectId), result)
        const { plan, hindrances } = await withDescriptions(async () => {
          const rows = readsFrom(await snapshot())
          return draftRun(rows, new KnownModels(rows, unavailable), missing, nodeId)
        }, unavailable)
        if (hindrances.length && !unfinished) return { unknown: hindrances.join(' ') }
        const each = await untilClosed(prices.lately(orderOf(plan)))
        if ('credits' in each) return { credits: creditsFor(each.credits, plan.count) }
        // Higgsfield would complain about the same, in words that name its parameters.
        return hindrances.length && !each.problem ? { unknown: hindrances.join(' ') } : each
      } catch (error) {
        if (error instanceof Refusal) return { unknown: error.message }
        throw error
      }
    },
    async offer({ resultId, action, times = 2, modelId }) {
      const nothing: Offer = { models: [], modelId: null, sizes: [], price: { unknown: '' } }
      try {
        const unavailable = new Set<string>()
        const saved = action === 'upscale_result' ? await measureSaved(files, staging.read, resultId) : undefined
        const { ways, tries } = await withDescriptions(() => inTurn(() => database.transaction(async (sql) => {
          const rows = new RowStore(sql)
          const ways = await waysFor({
            rows, models: new KnownModels(rows, unavailable), missing: missingIn(files, sql),
          }, async () => saved?.measured ?? null, resultId, action, action === 'upscale_result' ? times : undefined)
          return { ways, tries: await toTry(rows, ways, modelId) }
        })), unavailable)
        const asked = await Promise.all(tries.map(async ({ plan, why }) => (plan ? untilClosed(prices.lately(orderOf(plan))) : { unknown: why })))
        const known = asked.findIndex((price) => 'credits' in price)
        const { model, sizes } = tries.at(known)!
        return { models: ways.map(({ model: { id, name } }) => ({ id, name })), modelId: model.id, sizes, price: asked.at(known)! }
      } catch (error) {
        if (error instanceof Refusal) return { ...nothing, price: { unknown: error.message } }
        throw error
      }
    },
    async lookForJobs(runId) {
      const [run, unclear] = await staging.read((rows) => Promise.all([rows.get('runs', runId), rows.all('jobs', { runId, state: 'unclear' })]))
      if (!run) return { unknown: 'This Run no longer exists.' }
      const recent = await Promise.race([generator.recent?.(run.kind), isClosing])
        .catch((error: unknown) => noteError('The newest Jobs were not read', error))
      if (!recent) return { unknown: 'HiggsFlow could not look at your Jobs on Higgsfield.' }
      if ('unknown' in recent) return recent
      const sent = await knownFiles.sentAs(run, firstSent(unclear))
      // Only now, so that a Job that was accepted meanwhile is not taken for another one.
      const { found, reachesBack } = await staging.read((rows) => lookAmong(rows, run, recent, sent))
      for (const { id, picture } of found) if (picture !== null) picturesOfJobs.set(id, picture)
      return {
        jobs: found.map(({ id, madeAt, state, hasPicture, jobId }) => ({ id, madeAt, state, hasPicture, jobId })),
        reachesBack, ...(recent.workspace !== undefined && { workspace: recent.workspace }),
      }
    },
    pictureOfJob: (id) => picturesOfJobs.get(id) ?? null,
    forgetPrices: () => prices.forget(),
    async missingFiles(projectId) {
      const results = await readsFrom(await snapshot()).all('results', { projectId })
      const folder = await folderOfProject(projectId)
      const missing = await Promise.all(results.map(async (result) => ({ resultId: result.id, files: await files.missing(folder, result) })))
      return missing.filter((each) => each.files.length)
    },
    useProject: (id) => inTurn(async () => {
      needSpace(await freeSpace())
      await database.query('UPDATE app_state SET last_project_id = id FROM projects WHERE id = $1', [id])
      if (kept?.rows.projects.some((project) => project.id === id)) kept = { ...kept, lastProjectId: id }
    }),
    async describeModel(id) {
      const unavailable = new Set<string>()
      return withDescriptions(async () => new KnownModels(readsFrom(await snapshot()), unavailable).describe(id), unavailable)
    },
    async refreshModels() {
      try {
        const list = await models.list()
        await aboutHiggsfield((rows) => rememberList(rows, list))
      } catch {
        return false
      }
      const used = new Set((await snapshot()).rows.nodes.flatMap(({ modelId }) => modelId ?? []))
      await Promise.all([...used].map((id) => readModel(id)))
      return true
    },
    refreshVoices: () => (readingVoices ??= readVoices()),
    importPrototype: (stored) => inTurn(async () => {
      try {
        if (await isImported(database)) return null
        tell((await save(surroundings, null, (rows, sql) => importPrototype(rows, sql, stored))).change)
        // No Change says which Project is open now.
        forget()
        // The rest is saved already, so this may fail: the next start goes on with it.
        await movePictures(database, files, forget).catch((error: unknown) => noteError('Not all pictures were moved into files', error))
        return null
      } catch (error) {
        if (!(error instanceof Refusal)) noteError('The prototype was not imported', error)
        return notImported(isAlmostFull(await freeSpace().catch(() => Infinity)))
      }
    }),
    activity: (limit = 100) => inTurn(() => database.transaction((sql) => readActivity(sql, limit))),
    activityOf: (projectId, limit, before) => inTurn(() => database.transaction((sql) => readActivityOf(sql, projectId, limit, before))),
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async idle(signal) {
      const { promise, resolve } = Promise.withResolvers<void>()
      calledOff = promise
      signal?.addEventListener('abort', () => {
        if (calledOff === promise) calledOff = null
        resolve()
      }, { once: true })
      while (working.size || beingSent.size) await Promise.allSettled([...working, ...beingSent])
    },
    close: () => (closed ??= (async () => {
      closing.abort()
      descriptions.stop()
      prices.stop()
      // They clean up behind them.
      await Promise.allSettled(working)
      await Promise.race([Promise.allSettled(beingSent), wait(TIME_TO_ANSWER_MS, undefined, { ref: false })])
      await backingUp
      await inTurn(() => database.close())
    })()),
  }
}
