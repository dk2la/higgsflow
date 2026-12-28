import type { Rows } from '../shared/changes'
import type { Price } from '../shared/credits'
import { noteError } from '../shared/errorNotes'
import { orderOf, type Generator, type Order } from './generator'
import { Refusal } from './refusal'

/** What a Run is for. All of it is fixed when Generate is pressed. */
export type Plan = Pick<
  Rows['runs'], 'projectId' | 'nodeId' | 'kind' | 'name' | 'prompt' | 'modelId' | 'modelName' | 'settings' | 'madeFrom' | 'count'
>

/** The Credits one Job for this Order takes. Never rejects. */
export async function askPrice(generator: Generator, order: Order): Promise<Price> {
  try {
    const price = await generator.price(order)
    if ('credits' in price && !(Number.isFinite(price.credits) && price.credits >= 0)) throw new Error(`${price.credits} is not a price`)
    return price
  } catch (error) {
    if (error instanceof Refusal) return { unknown: error.message }
    noteError('A price could not be read', error)
    return { unknown: 'The price could not be read from Higgsfield. Check your connection and try again.' }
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

/**
 * The Runs that Actions sent together are about to start. What a Run is for is fixed when it is planned: nothing that is
 * changed while its price is asked for gets into it.
 */
export class PlannedRuns {
  readonly #runs = new Map<string, { plan: Plan; price?: Price }>()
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

  /** What the Run of this Node is for and takes. `make` plans it, which is done once. */
  async priced(nodeId: string, make: () => Promise<Plan>): Promise<{ plan: Plan; price: Price }> {
    let run = this.#runs.get(nodeId)
    if (!run) this.#runs.set(nodeId, (run = { plan: await make() }))
    if (!run.price) throw new PriceNeeded()
    return { plan: run.plan, price: run.price }
  }

  /** Asks for all prices that are missing, at once. */
  async askPrices(ask: (order: Order) => Promise<Price>): Promise<void> {
    await Promise.all([...this.#runs.values()].map(async (run) => { run.price ??= await ask(orderOf(run.plan)) }))
  }
}
