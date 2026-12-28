import { z } from 'zod'
import type { Rows } from '../../shared/changes'
import { titleOf } from '../../shared/media'
import { hindranceOf, modelsFor, settingsFor, TIMES, type Measured, type Offer, type ResultAction, type Times } from '../../shared/resultRuns'
import { SAMPLE_MODELS } from '../../shared/sampleModels'
import type { Model } from '../../shared/types'
import { measureSaved } from '../files'
import { orderOf } from '../generator'
import type { KnownModels } from '../models'
import { keyOfRun, type Plan } from '../prices'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'
import { defineAction, type Context } from './action'
import { existing, nameOf, resultId } from './board'
import { startRun } from './startRun'

type Needed = Pick<Context<unknown>, 'rows' | 'models' | 'missing' | 'notYet'>

/** What a Model of the list would make of a Result, or why it cannot. */
interface Way {
  model: Pick<Model, 'id' | 'name'>
  /** For upscaling, both sizes. */
  sizes: Offer['sizes']
  /** What the Run would be for. */
  plan: Plan | null
  /** Set if there is no plan. */
  why: string
}

const SAMPLES = new Set(SAMPLE_MODELS.map(({ id }) => id))

/** The Models of the list that Higgsfield offers, in its order. All of them while nobody can say, because the app knows only its samples. */
async function offered(rows: RowStore, action: ResultAction, kind: Rows['results']['kind']): Promise<string[]> {
  const listed = new Set((await rows.all('models', { listed: true })).map(({ id }) => id))
  const isRead = [...listed].some((id) => !SAMPLES.has(id))
  return modelsFor(action, kind).filter((id) => !isRead || listed.has(id))
}

/**
 * What each Model that Higgsfield offers would make of a Result. Throws a `Refusal` with everything that keeps it from being done,
 * whichever Model it is. `measure` says how large it is, and is asked only for upscaling.
 */
export async function waysFor(
  { rows, models, missing, notYet }: Needed, measure: (result: Rows['results']) => Promise<Measured | null>, id: string, action: ResultAction, times: Times | undefined,
): Promise<Way[]> {
  const result = await existing(rows, 'results', id)
  const why = hindranceOf(action, result, await rows.all('runs', { projectId: result.projectId, resultId: id }), await missing(result))
  if (why) throw new Refusal(why)
  const measured = action === 'upscale_result' ? await measure(result) : null
  const nodeId = result.nodeId && (await rows.get('nodes', result.nodeId)) ? result.nodeId : ''
  const ways: Way[] = []
  for (const modelId of await offered(rows, action, result.kind)) ways.push(await wayOf({ models, notYet }, modelId, { result, nodeId, action }, measured, times))
  return ways
}

async function wayOf(
  { models, notYet }: { models: KnownModels; notYet: Needed['notYet'] }, modelId: string,
  { result, nodeId, action }: { result: Rows['results']; nodeId: string; action: ResultAction }, measured: Measured | null, times: Times | undefined,
): Promise<Way> {
  const model = await models.describe(modelId)
  if (!model) {
    const name = (await models.find(modelId))?.name ?? modelId
    return { model: { id: modelId, name }, sizes: [], plan: null, why: 'What Higgsfield’s models for this take could not be read. Check your connection and try again.' }
  }
  const all = new Map((times === undefined ? [undefined] : TIMES).map((each) => [each, settingsFor(model, result, measured, each)]))
  const sizes = [...all].flatMap(([each, made]) => (each === undefined ? [] : [{ times: each, makes: 'why' in made ? null : made.makes, why: 'why' in made ? made.why : null }]))
  const made = all.get(times)!
  if ('why' in made) return { model, sizes, plan: null, why: made.why }
  const plan: Plan = {
    projectId: result.projectId, nodeId, kind: result.kind, name: titleOf(result),
    prompt: result.prompt, modelId: model.id, modelName: model.name, settings: made.settings,
    madeFrom: JSON.stringify([model.id, made.settings]), count: 1, resultId: result.id, action,
  }
  const later = notYet(orderOf(plan))
  return { model, sizes, plan: later ? null : plan, why: later ?? '' }
}

/** Which of them to try: the one that was chosen, or all until one names a price. If none does, the last one says why. */
export async function toTry(rows: RowStore, ways: Way[], chosen: string | undefined): Promise<Way[]> {
  if (!ways.length) throw new Refusal('Higgsfield does not offer a Model for this at the moment.')
  if (chosen === undefined) {
    const possible = ways.filter(({ plan }) => plan)
    return possible.length ? possible : ways.slice(-1)
  }
  const way = ways.find(({ model }) => model.id === chosen)
  if (way) return [way]
  const name = (await rows.get('models', chosen))?.name ?? chosen
  throw new Refusal(`This cannot be done with ${name}. Use one of: ${ways.map(({ model }) => `${model.name} (${model.id})`).join(', ')}.`)
}

type Saved = Awaited<ReturnType<typeof measureSaved>>

async function start(context: Context<{ id: string; model?: string | undefined; credits: number }>, action: ResultAction, times?: Times, saved?: Saved): Promise<{ summary: string; result: { id: string } }> {
  const { rows, runs, input, measure } = context
  const result = await existing(rows, 'results', input.id)
  const what = `${action === 'upscale_result' ? 'upscaling' : 'removing the background of'} "${nameOf(result)}"`
  // One that is only added together with this was not there before.
  const ways = await waysFor(context, async (each) => (saved ? saved.measured : measure(each)), input.id, action, times)
  const tries = await toTry(rows, ways, input.model)
  for (const { plan, why } of tries) {
    if (!plan) throw new Refusal(why)
    const planned = await runs.priced(`${keyOfRun(plan)} ${plan.modelId}`, async () => plan)
    if ('unknown' in planned.price && plan !== tries.at(-1)!.plan) continue
    const id = await startRun(context, planned, input.credits, { what, again: 'Try again' })
    return { summary: `${action === 'upscale_result' ? 'upscale' : 'remove the background of'} ${nameOf(result)}`, result: { id } }
  }
  throw new Error('There is always one to try')
}

const model = z.string().optional()
const credits = z.number().nonnegative().describe('The Credits that were shown for it.')

export const upscaleResult = defineAction({
  name: 'upscale_result',
  description: 'Starts a Run that makes a picture or video Result two or four times as large, which takes Credits. It is refused if it takes more Credits now than you give. The original stays as it is, and the new Result appears beside it on the same Node, undecided. The Node can generate meanwhile. Returns the id of the Run at once; the Result arrives later.',
  input: z.strictObject({
    id: resultId, times: z.literal(TIMES).describe('How many times as wide and as high.'),
    model: model.describe('The id of the Model that does it. read_result_price names those there are. Left out, the app chooses one.'), credits,
  }),
  undoable: 'stays',
  needsApproval: 'credits',
  stage: async ({ id }, { files, read }) => ({ staged: [], found: await measureSaved(files, read, id) }),
  run: (context) => start(context, 'upscale_result', context.input.times, context.found),
})

export const removeBackground = defineAction({
  name: 'remove_background',
  description: 'Starts a Run that removes the background of a picture or video Result, which takes Credits. It is refused if it takes more Credits now than you give. The original stays as it is, and the new Result appears beside it on the same Node, undecided. The Node can generate meanwhile. Returns the id of the Run at once; the Result arrives later.',
  input: z.strictObject({ id: resultId, model: model.describe('The id of the Model that does it. Left out, the app chooses one.'), credits }),
  undoable: 'stays',
  needsApproval: 'credits',
  run: (context) => start(context, 'remove_background'),
})
