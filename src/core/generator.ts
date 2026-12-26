import type { MediaKind, ModelSummary } from '../shared/types'
import { Refusal } from './refusal'

/** What a Run asks for, once per Result. Everything is fixed when Generate is pressed. */
export interface Order {
  model: ModelSummary
  /** Every parameter value to send. */
  settings: Record<string, unknown>
  /** What the Node was called. */
  name: string
}

export interface Made {
  /** A data URL. `null` for 3D, which is drawn from `seed`. */
  src: string | null
  seed: number
}

/** Makes Results. Handed to the core from outside. */
export interface Generator {
  /** The Credits one Result takes. */
  credits(kind: MediaKind, settings: Record<string, unknown>): number
  /** Makes one Result. May take as long as it needs: nothing waits for it. */
  make(order: Order): Promise<Made>
}

export const NO_GENERATOR: Generator = {
  credits() { throw new Refusal('HiggsFlow has nothing to generate with.') },
  make: () => Promise.reject(new Error('There is no generator')),
}
