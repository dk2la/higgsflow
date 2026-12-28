import { z } from 'zod'
import { Refusal } from '../core'
import type { JobState, Rows } from '../shared/changes'
import { creditsFor } from '../shared/credits'
import { taskOf, TASKS, TIMES } from '../shared/resultRuns'
import { goesOn, heldUp, isGivenUp, ONLY_USER_SETTLES, unsettled } from '../shared/runs'
import { budgetOf, findProject } from './projects'
import { listed, named, nameOf, shorten } from './size'
import { defineReading, type CoreForAgents } from './tool'
import { secondsToWait, waitFor } from './waiting'

export const readPrice = defineReading({
  name: 'read_price',
  description: 'Says how many Credits generating on a Node would take now, for all its Results together. 0 means that it is free. "credits" is null when nobody knows, and "reason" says why, for example what the Node still needs, or what the user has to put right with Higgsfield. It can still cost something then, and is not generated before the price is known. Nothing is generated and nothing is spent. "budgetLeft" is what is left of the Budget of its Project: a Run that takes no more starts without Approval. If it is missing, there is no Budget, and the user is asked about every Run.',
  input: z.strictObject({ nodeId: z.string().describe('The id of the Node.') }),
  async read({ nodeId }, core) {
    const snapshot = await core.snapshot()
    const node = snapshot.rows.nodes.find(({ id }) => id === nodeId)
    if (!node) throw new Refusal('This Node no longer exists.')
    const price = await core.price(nodeId)
    return {
      node: named(node), ...(node.kind !== 'text' && { results: node.variants }),
      ...('unknown' in price ? { credits: null, reason: shorten(price.unknown, 1500) } : price),
      ...budgetOf(snapshot, findProject(snapshot, node.projectId)),
    }
  },
})

export const readResultPrice = defineReading({
  name: 'read_result_price',
  description: 'Says how many Credits it would take now to upscale a picture or video Result, or to remove its background. "models" are the Models that can do it, and "model" is the one this is about. "sizes" says how large it would be, or why the Model cannot make it so large. "credits" is null when it cannot be done or nobody knows them, and "reason" says why; 0 means that it is free. Nothing is generated and nothing is spent. "budgetLeft" is what is left of the Budget of its Project.',
  input: z.strictObject({
    resultId: z.string().describe('The id of the Result.'),
    action: z.enum(TASKS).describe('The Action it is about.'),
    times: z.literal(TIMES).optional().describe('For upscale_result: how many times as wide and as high. Left out, it is 2.'),
    model: z.string().optional().describe('The id of the Model to do it with. Left out, the app chooses one.'),
  }),
  async read({ resultId, action, times, model }, core) {
    const snapshot = await core.snapshot()
    const result = snapshot.rows.results.find(({ id }) => id === resultId)
    if (!result) throw new Refusal('This Result no longer exists.')
    const { models, modelId, sizes, price } = await core.offer({ resultId, task: action, times, modelId: model })
    const own = models.find(({ id }) => id === modelId)
    return {
      result: named(result), action, ...(own && { model: named(own) }), ...(models.length && { models: models.map(named) }),
      ...(sizes.length && { sizes: sizes.map(({ times, makes, why }) => ({ times, ...(makes === null ? { why } : { makes }) })) }),
      ...('unknown' in price ? { credits: null, reason: shorten(price.unknown, 1500) } : price),
      ...budgetOf(snapshot, findProject(snapshot, result.projectId)),
    }
  },
})

/** Why a Result will not come, for Jobs that do not say so themselves. */
const WHY: Record<Exclude<JobState, 'arrived'>, string> = {
  waiting: 'It was never sent, because HiggsFlow closed before. It took no Credits.',
  uploading: 'It was never sent, because HiggsFlow closed while it uploaded the files for it. It took no Credits.',
  sending: 'It is not known yet whether Higgsfield took it.',
  accepted: 'Higgsfield took it, but HiggsFlow closed before it arrived.',
  failed: 'Why is not known.',
  unclear: 'Nobody can know whether Higgsfield took it, so it counts as paid. HiggsFlow does not send it again.',
  unrecognised: 'The user recognised it in nothing that Higgsfield has. It counts as paid all the same.',
}

/**
 * Whether it is certain that Higgsfield took no Credits for a Job, as for the Budget: it was never sent, or it was refused. One that
 * came with a Project file says neither why it failed nor what Higgsfield called it, so of that nobody knows.
 */
const tookNothing = ({ state, sentAt, higgsfieldId, reason }: Rows['jobs']): boolean =>
  sentAt === null || (state === 'failed' && higgsfieldId === null && reason !== null)

interface Look {
  run: Rows['runs']
  jobs: Rows['jobs'][]
  results: Rows['results'][]
  /** The Result it works on. */
  original: Rows['results'] | undefined
  isOnBoard: boolean
}

async function lookAt(core: CoreForAgents, id: string): Promise<Look> {
  const { rows } = await core.snapshot()
  const run = rows.runs.find((each) => each.id === id)
  if (!run) throw new Refusal('There is no such Run.')
  return {
    run, jobs: rows.jobs.filter(({ runId }) => runId === id), results: rows.results.filter(({ runId }) => runId === id),
    original: rows.results.find((result) => result.id === run.resultId), isOnBoard: rows.nodes.some((node) => node.id === run.nodeId),
  }
}

const isOver = ({ run }: Look) => run.state !== 'running'

/** How a Run stands. Of what it asked for, each Result is there, awaited, or not to come. */
function describe(look: Look) {
  const { run, jobs, results, original, isOnBoard } = look
  const over = isOver(look)
  const open = jobs.filter(({ state }) => state !== 'arrived')
  const awaited = over ? [] : open.filter(goesOn)
  const held = heldUp([run], jobs)
  const waitsForUser = unsettled([run], jobs, run.nodeId).length > 0
  const notArrived = open.filter((job) => !awaited.includes(job))
  return {
    id: run.id, ...(run.resultId !== null && { action: taskOf(run.modelId), ...(original && { result: named(original) }) }),
    ...(run.nodeId && { node: { id: run.nodeId, name: nameOf(run), ...(!isOnBoard && { deleted: true }) } }), state: run.state, asked: run.count,
    ...listed('results', results, 5000, (result) => ({ ...named(result), status: result.status })),
    ...(awaited.length && { awaited: awaited.length }),
    ...(held && { heldUp: shorten(held, 600) }),
    ...listed('notArrived', notArrived, 5000, (job) => {
      const { state, sentAt, reason } = job
      const why = reason === null ? WHY[state as keyof typeof WHY] : shorten(reason, 600)
      return {
        state, reason: state === 'failed' && sentAt === null ? `It was not sent and took no Credits. ${why}` : why,
        ...(!run.practice && { credits: tookNothing(job) ? 0 : run.credits }),
      }
    }),
    ...(notArrived.some(isGivenUp) && { canBeFetched: 'What was given up is paid for. fetch_again tries to bring it, without generating it again.' }),
    ...(waitsForUser && { waitsForUser: ONLY_USER_SETTLES }),
    ...(run.practice ? { practice: true } : over && { creditsUsed: creditsFor(run.credits, jobs.filter((job) => !tookNothing(job)).length) }),
    ...(!over && { more: 'It is not over yet. Ask again to go on waiting.' }),
  }
}

export const waitForRun = defineReading({
  name: 'wait_for_run',
  description: 'Waits until a Run is over, and says which Results it brought and why others did not arrive. The "credits" of one that did not are what counts as paid for it: 0 if Higgsfield certainly did not take it. With "waitsForUser" nobody knows whether Higgsfield took a Job, and only the user can settle it: tell them, and do not wait for that. When the time is up before, it says how the Run stands: then ask again. read_node gives the id of the Run of a Node as "run". A Run with "practice" was made without Higgsfield and took no Credits.',
  input: z.strictObject({ id: z.string().describe('The id of the Run.'), seconds: secondsToWait }),
  read: async ({ id, seconds }, core, { signal }) => describe(await waitFor({
    look: () => lookAt(core, id), isOver, seconds, signal,
    listen: (changed) => core.onChange(({ written }) => { if (written.some((row) => row.table === 'runs' && row.id === id)) changed() }),
  })),
})
