import { setTimeout as wait } from 'node:timers/promises'
import type { Transaction } from '@electric-sql/pglite'
import type { Actor, Rows } from '../shared/changes'
import { inCredits, type Price } from '../shared/credits'
import { noteError } from '../shared/errorNotes'
import { goesOn } from '../shared/runs'
import { RECEIVE_RESULT } from './activity'
import { WrongFile } from './download'
import type { Files, Staged } from './files'
import { orderOf, Unclear, type Generator, type Made, type Order } from './generator'
import type { Places } from './places'
import { Refusal } from './refusal'
import type { RowStore } from './rows'
import type { Entry } from './save'

type Run = Rows['runs']
type Job = Rows['jobs']
type Work<Result> = (rows: RowStore, sql: Transaction) => Promise<Entry & { result: Result }>

/** What a Job needs on its way to a Result. */
export interface Surroundings {
  generator: Generator
  files: Files
  places: Places
  now(): number
  /** Aborted when the app quits. */
  signal: AbortSignal
  /** What one Job takes now. Never rejects. */
  price(order: Order): Promise<Price>
  /** Saves what no Action asked for. Without an actor it is not in the Activity. */
  save<Result>(actor: Actor | null, work: Work<Result>): Promise<Result>
  /** The same, again and again until it works or the app quits. Says whether it worked, and tells every error to `failed`. */
  saveUntilDone(actor: Actor | null, work: Work<null>, failed?: (error: unknown) => void): Promise<boolean>
  /** Rejects unless everything saved so far would also be there after a power cut. */
  flush(): Promise<void>
  /** While the app is about to restart, no Job is sent: resolves when that is over. `null` if Jobs may be sent now. */
  heldBack(): Promise<void> | null
  /** Does something the app should not quit in the middle of. A restart waits for it, and quitting too, but not for long. */
  beforeQuitting<Result>(work: () => Promise<Result>): Promise<Result>
}

const NOT_IN_ACTIVITY = { actions: [], summary: '' }

/** What a Result may take on the disk, in bytes. Pictures take less. */
const ROOM_FOR_RESULT = 100_000_000

/** A Job that waited longer for its turn is only sent if it takes no more Credits than when Generate was pressed. In milliseconds. */
const PRICE_IS_OLD = 60_000

/** Between two tries to fetch a file, in milliseconds. Each pause is twice as long as the one before. */
const FIRST_PAUSE = 1000
const LONGEST_PAUSE = 5 * 60_000
/** How often a file is fetched again when the file itself is wrong, which takes about a quarter of an hour. */
const MOST_WRONG_FILES = 10

/** Whether the Job is still there. Not when its Project is deleted, also if only the last step of that is missing. */
const isWanted = async (rows: RowStore, job: Job) => rows.mayChange(job.projectId) && (await rows.get('jobs', job.id)) !== null

/** Sends a waiting Job as soon as it is its turn, and brings its Result. Never rejects. */
export async function carryOut(surroundings: Surroundings, actor: Actor, run: Run, job: Job): Promise<void> {
  const free = await surroundings.places.take()
  try {
    const id = await send(surroundings, actor, run, job)
    if (id !== null) await bring(surroundings, actor, run, job, id)
  } finally {
    free()
  }
}

/** Goes on with a Job from before the app was opened. Never rejects. */
export async function goOn(surroundings: Surroundings, actor: Actor, run: Run, job: Job): Promise<void> {
  if (job.higgsfieldId === null) return carryOut(surroundings, actor, run, job)
  const free = surroundings.places.occupy()
  try {
    await bring(surroundings, actor, run, job, job.higgsfieldId)
  } finally {
    free()
  }
}

/**
 * The only place that sends a Job, and that happens once in its life. Gives Higgsfield's id, or `null` if there is nothing to wait for.
 *
 * Before Higgsfield is asked, the Job is saved as "sending", and that is on the disk. So whenever the app stops, a Job that was
 * certainly not sent can be told from one that may have been.
 */
async function send(surroundings: Surroundings, actor: Actor, run: Run, job: Job): Promise<string | null> {
  const { generator, now, signal, save, saveUntilDone, flush, heldBack, beforeQuitting } = surroundings
  const order = orderOf(run)
  let pricedAt = run.startedAt
  try {
    // If it is held back meanwhile, all of this is looked at again afterwards.
    do {
      await heldBack()
      if (signal.aborted) return null
      await surroundings.files.needRoomFor(ROOM_FOR_RESULT)
      if (now() - pricedAt > PRICE_IS_OLD) {
        await checkPrice(surroundings, run, order)
        pricedAt = now()
      }
    } while (heldBack())
  } catch (error) {
    if (!signal.aborted) await end(surroundings, actor, run, job, { state: 'failed' }, error)
    return null
  }
  return beforeQuitting(async () => {
    if (signal.aborted) return null
    try {
      const isSaved = await save(null, async (rows) => {
        // Whatever led here, one that is not waiting was sent before.
        const wanted = (await isWanted(rows, job)) && (await rows.get('jobs', job.id))!.state === 'waiting'
        if (wanted) await rows.update('jobs', job.id, { state: 'sending', sentAt: now() })
        return { ...NOT_IN_ACTIVITY, result: wanted }
      })
      if (!isSaved) return null
      await flush()
    } catch (error) {
      await end(surroundings, actor, run, job, { state: 'failed', sentAt: null }, error)
      return null
    }
    let id: string
    try {
      id = (await generator.send(order)).id
    } catch (error) {
      await end(surroundings, actor, run, job, { state: error instanceof Refusal ? 'failed' : 'unclear' }, error)
      return null
    }
    await saveUntilDone(null, async (rows) => {
      if (await isWanted(rows, job)) await rows.update('jobs', job.id, { state: 'accepted', higgsfieldId: id })
      return { ...NOT_IN_ACTIVITY, result: null }
    })
    // The Job is known without this. Only after a power cut it would be unclear.
    await flush().catch((error: unknown) => noteError('The id of a Job was not flushed to the disk', error))
    return id
  })
}

/** Throws if one Job takes more Credits now than the user agreed to. */
async function checkPrice({ price }: Surroundings, run: Run, order: Order): Promise<void> {
  const now = await price(order)
  if ('unknown' in now) throw new Refusal(`It is not known any more how many credits it takes. ${now.unknown}`)
  if (now.credits > run.credits) throw new Refusal(`It takes ${inCredits(now.credits)} now, not ${run.credits}.`)
}

/**
 * Waits for the Result of a Job that was accepted, and brings its file. The Job is paid for, so whatever is in the way is tried again
 * until Higgsfield says that there is no Result. Each time it says anew where the file is: the app remembers only the id.
 */
async function bring(surroundings: Surroundings, actor: Actor, run: Run, job: Job, id: string): Promise<void> {
  const { generator, files, signal } = surroundings
  const held = heldBy(surroundings, job)
  let wrongFiles = 0
  for (let pause = FIRST_PAUSE; !signal.aborted; pause = Math.min(pause * 2, LONGEST_PAUSE)) {
    let made: Made
    try {
      made = await generator.follow(id, orderOf(run), { signal, held })
    } catch (error) {
      if (!signal.aborted) await end(surroundings, actor, run, job, { state: 'failed' }, error)
      return
    }
    try {
      const staged = made.src === null ? null : await files.stageMade(made.src, run.kind, signal)
      return await receive(surroundings, actor, run, job, made, staged, held)
    } catch (error) {
      if (signal.aborted) return
      if (pause === FIRST_PAUSE) noteError('The file of a Result was not fetched. It is tried again', error)
      if (error instanceof WrongFile && ++wrongFiles === MOST_WRONG_FILES) {
        const reason = new Refusal(`${error.message} You find the result on Higgsfield’s site.`, { cause: error })
        return end(surroundings, actor, run, job, { state: 'failed' }, reason)
      }
      held(error instanceof Refusal ? error.message : 'The file could not be saved.')
    }
    await wait(pause, undefined, { signal }).catch(() => {})
  }
}

/** Saves what a Job is held up by, so that its Node can say it. If that does not work, only this is missing. */
function heldBy({ save, signal }: Surroundings, job: Job): (reason: string | null) => void {
  let said = job.reason
  return (reason) => {
    if (reason === said || signal.aborted) return
    said = reason
    void save(null, async (rows) => {
      if ((await isWanted(rows, job)) && (await rows.get('jobs', job.id))!.state === 'accepted') await rows.update('jobs', job.id, { reason })
      return { ...NOT_IN_ACTIVITY, result: null }
    }).catch(() => {})
  }
}

/** Saves a Result that arrived in the Project and Node its Run was started from. */
async function receive(
  { files, now, saveUntilDone }: Surroundings, actor: Actor, run: Run, job: Job, { seed }: Made, staged: Staged | null, held: (reason: string) => void,
): Promise<void> {
  const all = staged ? [staged] : []
  let isSaved = false
  try {
    isSaved = await saveUntilDone(actor, async (rows, sql) => {
      // The try before may have failed after the file was placed.
      await files.takeBack(all)
      if (await isWanted(rows, job)) {
        await rows.insert('results', {
          id: crypto.randomUUID(), projectId: run.projectId, nodeId: run.nodeId, runId: run.id, jobId: job.id, kind: run.kind,
          // The Node may have been deleted meanwhile. Its undecided Results are in the Trash, and so is this one.
          status: (await rows.get('nodes', run.nodeId)) ? 'new' : 'trashed',
          origin: 'generated', name: run.name, ...(staged ? await files.place(sql, staged, run.projectId, run) : { file: null, parts: [] }),
          seed, prompt: run.prompt, modelId: run.modelId, modelName: run.modelName, settings: run.settings, credits: run.credits,
          madeFrom: run.madeFrom, createdAt: now(), practice: run.practice, cameFrom: null, position: await rows.nextPosition(),
        })
        await endJob(rows, job, { state: 'arrived', reason: null })
      }
      return { actions: [RECEIVE_RESULT], summary: `receive a Result of ${run.name}`, result: null }
    }, (error) => held(error instanceof Refusal ? error.message : 'The result could not be saved.'))
  } finally {
    if (!isSaved) await files.takeBack(all)
    await files.discard(all)
  }
}

/** Ends a Job without a Result, and keeps on trying until that is saved. */
async function end(
  { saveUntilDone }: Surroundings, actor: Actor, run: Run, job: Job, how: { state: 'failed' | 'unclear'; sentAt?: null }, error: unknown,
): Promise<void> {
  noteError('A Result did not arrive', error)
  const reason = error instanceof Refusal || error instanceof Unclear ? error.message : null
  await saveUntilDone(actor, async (rows) => {
    if (await isWanted(rows, job)) await endJob(rows, job, { ...how, reason })
    return { actions: [RECEIVE_RESULT], summary: `end a Job of ${run.name}`, result: null }
  })
}

/** Ends a Job, and with the last one its Run, so that its Node can generate again. */
async function endJob(rows: RowStore, job: Job, end: Partial<Job>): Promise<void> {
  await rows.update('jobs', job.id, end)
  const jobs = await rows.all('jobs', { runId: job.runId })
  if (jobs.some(goesOn)) return
  await rows.update('runs', job.runId, { state: jobs.every(({ state }) => state === 'arrived') ? 'done' : 'failed' })
}
