import type { Transaction } from '@electric-sql/pglite'
import type { Actor, JobState, Rows } from '../shared/changes'
import { noteError } from '../shared/errorNotes'
import { RECEIVE_RESULT } from './activity'
import type { Files } from './files'
import { orderOf, type Generator, type Made } from './generator'
import { Refusal } from './refusal'
import type { RowStore } from './rows'
import type { Entry } from './save'

type Run = Rows['runs']
type Job = Rows['jobs']

/** What a Job needs on its way to a Result. */
export interface Surroundings {
  generator: Generator
  files: Files
  now(): number
  /** Aborted when the app quits. */
  signal: AbortSignal
  /** Called when Higgsfield has taken the Job and that is saved. */
  sent(): void
  /** Saves what no Action asked for. Without an actor it is not in the Activity. */
  save<Result>(actor: Actor | null, work: (rows: RowStore, sql: Transaction) => Promise<Entry & { result: Result }>): Promise<Result>
  /** The same, again and again until it works or the app quits. */
  saveUntilDone(actor: Actor | null, work: (rows: RowStore) => Promise<Entry & { result: null }>): Promise<void>
}

const NOT_IN_ACTIVITY = { actions: [], summary: '' }

/** Whether the Job is still there. Not when its Project is deleted, also if only the last step of that is missing. */
const isWanted = async (rows: RowStore, job: Job) => rows.mayChange(job.projectId) && (await rows.get('jobs', job.id)) !== null

/**
 * Sends a waiting Job of a Run that was just saved, and brings its Result. Never rejects.
 *
 * Before Higgsfield is asked, the Job is saved as "sending". So whenever the app stops, a Job that was certainly not sent can be told
 * from one that may have been. Nothing here sends a Job a second time.
 */
export async function carryOut(surroundings: Surroundings, actor: Actor, run: Run, job: Job): Promise<void> {
  const { generator, now, signal, save, saveUntilDone } = surroundings
  const end = async (state: 'failed' | 'unclear', error: unknown) => {
    if (signal.aborted) return // the next start finds the Job as it is
    noteError('A Result did not arrive', error)
    await saveUntilDone(actor, async (rows) => {
      if (await isWanted(rows, job)) await endJob(rows, job, { state, reason: error instanceof Refusal ? error.message : null })
      return { actions: [RECEIVE_RESULT], summary: `end a Job of ${run.name}`, result: null }
    })
  }

  try {
    const isSaved = await save(null, async (rows) => {
      const wanted = await isWanted(rows, job)
      if (wanted) await rows.update('jobs', job.id, { state: 'sending', sentAt: now() })
      return { ...NOT_IN_ACTIVITY, result: wanted }
    })
    if (!isSaved || signal.aborted) return
  } catch (error) {
    return end('failed', error)
  }

  const order = orderOf(run)
  let id: string
  try {
    id = (await generator.send(order)).id
  } catch (error) {
    return end(error instanceof Refusal ? 'failed' : 'unclear', error)
  }
  await saveUntilDone(null, async (rows) => {
    if (await isWanted(rows, job)) await rows.update('jobs', job.id, { state: 'accepted', higgsfieldId: id })
    return { ...NOT_IN_ACTIVITY, result: null }
  })
  surroundings.sent()
  if (signal.aborted) return
  try {
    await receive(surroundings, actor, run, job, await generator.follow(id, order))
  } catch (error) {
    await end('failed', error)
  }
}

/** Saves a Result that arrived in the Project and Node its Run was started from. */
async function receive({ files, now, signal, save }: Surroundings, actor: Actor, run: Run, job: Job, { src, seed }: Made): Promise<void> {
  const staged = src === null ? null : await files.stageMade(src, signal)
  try {
    await save(actor, async (rows, sql) => {
      if (await isWanted(rows, job)) {
        await rows.insert('results', {
          id: crypto.randomUUID(), projectId: run.projectId, nodeId: run.nodeId, runId: run.id, jobId: job.id, kind: run.kind,
          // The Node may have been deleted meanwhile. Its undecided Results are in the Trash, and so is this one.
          status: (await rows.get('nodes', run.nodeId)) ? 'new' : 'trashed',
          origin: 'generated', name: run.name, ...(staged ? await files.place(sql, staged, run.projectId, run) : { file: null, parts: [] }),
          seed, prompt: run.prompt, modelId: run.modelId, modelName: run.modelName, settings: run.settings, credits: run.credits,
          madeFrom: run.madeFrom, createdAt: now(), practice: run.practice, cameFrom: null, position: await rows.nextPosition(),
        })
        await endJob(rows, job, { state: 'arrived' })
      }
      return { actions: [RECEIVE_RESULT], summary: `receive a Result of ${run.name}`, result: null }
    })
  } catch (error) {
    if (staged) await files.takeBack([staged])
    throw error
  } finally {
    if (staged) await files.discard([staged])
  }
}

const GOES_ON: JobState[] = ['waiting', 'sending', 'accepted']

/** Ends a Job, and with the last one its Run, so that its Node can generate again. */
async function endJob(rows: RowStore, job: Job, end: Pick<Job, 'state'> & Partial<Pick<Job, 'reason'>>): Promise<void> {
  await rows.update('jobs', job.id, end)
  const jobs = await rows.all('jobs', { runId: job.runId })
  if (jobs.some(({ state }) => GOES_ON.includes(state))) return
  await rows.update('runs', job.runId, { state: jobs.every(({ state }) => state === 'arrived') ? 'done' : 'failed' })
}
