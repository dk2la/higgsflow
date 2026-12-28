import { createHash } from 'node:crypto'
import type { Rows } from '../shared/changes'
import { creditsFor, sumOfCredits, type Price } from '../shared/credits'
import { noteError } from '../shared/errorNotes'
import { taskOf } from '../shared/resultRuns'
import { FewAtOnce } from './fewAtOnce'
import { orderOf, type FilesOfOrder, type Generator, type Order } from './generator'
import { Refusal } from './refusal'

/** What a Run is for. All of it is fixed when Generate is pressed. */
export type Plan = Pick<
  Rows['runs'], 'projectId' | 'nodeId' | 'kind' | 'name' | 'prompt' | 'modelId' | 'modelName' | 'settings' | 'madeFrom' | 'count' | 'resultId'
>

/** The same for Runs that would take each other's place: those of one Node, and those that do the same with one Result. */
export const keyOfRun = ({ nodeId, resultId, modelId }: Pick<Plan, 'nodeId' | 'resultId' | 'modelId'>): string =>
  (resultId === null ? nodeId : `${resultId} ${taskOf(modelId)}`)

/** The Credits one Job for this Order takes. Never rejects. */
async function askPrice(generator: Generator, order: Order, known: () => Promise<FilesOfOrder | null>): Promise<Price> {
  try {
    const price = await generator.price(order, known)
    if ('credits' in price && !(Number.isFinite(price.credits) && price.credits >= 0)) throw new Error(`${price.credits} is not a price`)
    return price
  } catch (error) {
    if (error instanceof Refusal) return { unknown: error.message }
    noteError('A price could not be read', error)
    return { unknown: 'The price could not be read from Higgsfield. Check your connection and try again.' }
  }
}

const HOUR = 60 * 60_000

/** Texts can be long, so not the values themselves. */
const keyOf = ({ model, settings }: Order): string =>
  createHash('sha256').update(JSON.stringify([model.id, settings])).digest('base64')

/** What one Job takes, for each Order somebody asked about. */
export class Prices {
  readonly #generator: Generator
  readonly #now: () => number
  /** The files of an Order, if Higgsfield has all of them. Uploads nothing. */
  readonly #filesOf: (order: Order) => Promise<FilesOfOrder | null>
  readonly #questions = new FewAtOnce<Price>()
  readonly #known = new Map<string, { credits: number; at: number }>()
  /** Goes up when all prices are forgotten, so that an answer from before is not remembered. */
  #round = 0

  constructor(generator: Generator, now: () => number, filesOf: (order: Order) => Promise<FilesOfOrder | null>) {
    this.#generator = generator
    this.#now = now
    this.#filesOf = filesOf
  }

  /** As it was within the last hour, or else as it is now. Only for looking. */
  async lately(order: Order): Promise<Price> {
    const known = this.#known.get(keyOf(order))
    return known && Math.abs(this.#now() - known.at) < HOUR ? { credits: known.credits } : this.#ask(order)
  }

  /** As it is now, before anything else that is asked for. */
  now(order: Order): Promise<Price> {
    return this.#ask(order, true)
  }

  /** For when others may apply, because another workspace pays. */
  forget(): void {
    this.#round++
    this.#known.clear()
  }

  /** Asks for no more. */
  stop(): void {
    this.#questions.stop()
  }

  #ask(order: Order, first = false): Promise<Price> {
    const key = keyOf(order)
    const round = this.#round
    return this.#questions.ask(`${round} ${key}`, async () => {
      const price = await askPrice(this.#generator, order, () => this.#filesOf(order))
      // Why one is not known may be over at any time.
      if (round === this.#round && 'credits' in price) this.#known.set(key, { credits: price.credits, at: this.#now() })
      return price
    }, first)
  }
}

/**
 * Thrown when an Action cannot go on before the price of its Run is there. The Actions are taken back, the prices of all their
 * Runs are asked for while others go on, and the Actions start again.
 */
export class PriceNeeded extends Error {}

/** What a Run is for, and the Credits each of its Jobs takes. */
export interface Begun {
  plan: Plan
  each: number
}

/** What has to be asked of Higgsfield before a Run starts. Neither rejects. */
export interface Questions {
  price(order: Order): Promise<Price>
  /** `null` if it is not known. */
  creditsLeft(): Promise<number | null>
}

export interface Planned {
  plan: Plan
  price: Price
  /** The Credits that are left for it, after the Runs planned before it. `null` if that is not known. */
  left: number | null
}

/**
 * The Runs that Actions sent together are about to start. What a Run is for is fixed when it is planned: nothing that is
 * changed while its price is asked for gets into it.
 */
export class PlannedRuns {
  readonly #runs = new Map<string, { plan: Plan; price?: Price }>()
  #left: number | null = null
  /**
   * Whether the user approved them for an Agent. What the Agent said about their Credits then no longer matters, because the user
   * was shown the real ones.
   */
  readonly approved: boolean

  constructor(approved = false) {
    this.approved = approved
  }

  /** Those whose price is known, in the order in which they were planned. */
  get begun(): Begun[] {
    return [...this.#runs.values()].flatMap(({ plan, price }) => (price && 'credits' in price ? [{ plan, each: price.credits }] : []))
  }

  /** What a Run is for and takes. `make` plans it, which is done once for each `key`. */
  async priced(key: string, make: () => Promise<Plan>): Promise<Planned> {
    let run = this.#runs.get(key)
    if (!run) this.#runs.set(key, (run = { plan: await make() }))
    if (!run.price) throw new PriceNeeded()
    const all = [...this.#runs.values()]
    const before = all.slice(0, all.indexOf(run)).map(({ plan, price }) => (price && 'credits' in price ? creditsFor(price.credits, plan.count) : 0))
    return { plan: run.plan, price: run.price, left: this.#left === null ? null : sumOfCredits([this.#left, ...before.map((credits) => -credits)]) }
  }

  /** Asks for all prices that are missing, at once, and for the Credits that are left. */
  async askPrices({ price, creditsLeft }: Questions): Promise<void> {
    const [left] = await Promise.all([
      creditsLeft(), ...[...this.#runs.values()].map(async (run) => { run.price ??= await price(orderOf(run.plan)) }),
    ])
    this.#left = left
  }
}
