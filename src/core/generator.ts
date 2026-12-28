import type { Price } from '../shared/credits'
import type { Rows } from '../shared/changes'
import type { HiggsfieldProblem } from '../shared/higgsfield'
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

/** One of several files that belong together. `name` is what the others call it, with folders if it has any: "textures/wood.png". */
export interface NamedFile {
  name: string
  /** Where it is, on the web or as a data URL. */
  src: string
}

export const orderOf = (run: Pick<Rows['runs'], 'modelId' | 'modelName' | 'kind' | 'settings' | 'name'>): Order => ({
  model: { id: run.modelId, name: run.modelName, kind: run.kind }, settings: run.settings, name: run.name,
})

export interface Made {
  /**
   * Where the file is, on the web or as a data URL, or `null` if there is none. A list if several files belong together, with the one
   * to show first.
   */
  src: string | NamedFile[] | null
  seed: number
}

/** For a Job that was taken, while its Result is not there. */
export interface Following {
  /** Aborted when the app quits. Then it does not matter what `follow` gives. */
  signal: AbortSignal
  /** Tells what the Job is held up by, in a sentence for the user, or `null` if by nothing. It can be told the same again. */
  held(reason: string | null): void
}

/** A Job the user has on Higgsfield, made with this app or without it. */
export interface RecentJob {
  /** Higgsfield's id for it. */
  id: string
  /** As Higgsfield names it here, which need not be how it lists the Model. */
  modelId: string
  modelName: string
  madeAt: number
  /** `ended`: without a Result. */
  state: 'goes on' | 'finished' | 'ended'
  /** What Higgsfield says it was made with, by parameter. It adds some, leaves some out, and can write one in another way. */
  values: Record<string, unknown>
  /** Higgsfield's ids for the files it was made from: those of Jobs that made one, and of uploads. */
  files: string[]
  /** Where a picture of its Result is on the web, if there is one. */
  picture: string | null
}

/** The newest Jobs of the user, or why nobody could look, as for a `Price`. */
export type RecentJobs = {
  jobs: RecentJob[]
  /** Whether these are all there are. Higgsfield names only some of many, the newest. */
  isAll: boolean
  /** The name of the workspace they belong to, which may be empty, if the user has others too: nothing is known of what is there. */
  workspace?: string
} | { unknown: string; problem?: HiggsfieldProblem['kind'] }

/** Nobody knows whether a Job was taken. The message is a sentence for the user that says what happened. */
export class Unclear extends Error {}

/** Makes Results. Handed to the core from outside. Each call may take as long as it needs: nothing else waits for it. */
export interface Generator {
  /** Set by one that only pretends. What it makes is marked as practice, and its Credits do not count as used. */
  practice?: true
  /** Why it cannot generate this at all, in a sentence for the user, or `null` if it can. Its price may be known all the same. */
  notYet?(order: Order): string | null
  /**
   * The Credits one Job for this Order takes now. Sends and uploads nothing. A rejection means that they are not known, too;
   * the sentence of a `Refusal` is then the reason.
   */
  price(order: Order): Promise<Price>
  /**
   * What is left of the Credits of the user, or `null` if nobody says. After a rejection, and without this, it is not known either.
   */
  creditsLeft?(): Promise<number | null>
  /**
   * Sends one Job, and gives Higgsfield's id for it as soon as it was taken. The core calls it once for each Job, ever.
   * Rejects with a `Refusal` only if it is certain that nothing was made, for example because a value was wrong. After any
   * other rejection nobody knows, and the Job is unclear. An `Unclear` says why.
   */
  send(order: Order): Promise<{ id: string }>
  /**
   * Waits for the Result of a Job that was taken, and says where it is. It is called again for the same Job after a restart, and when
   * a file could not be fetched. Rejects only when no Result will come, with a `Refusal` if the reason can be told: a lost
   * connection is no reason to give up a Job that is paid for.
   */
  follow(id: string, order: Order, following: Following): Promise<Made>
  /** The newest Jobs of this kind that the user has on Higgsfield, for looking for an unclear one. Changes nothing, and takes no Credits. */
  recent?(kind: MediaKind): Promise<RecentJobs>
}

const nothing = (): never => { throw new Refusal('HiggsFlow has nothing to generate with.') }
export const NO_GENERATOR: Generator = { price: async () => nothing(), send: async () => nothing(), follow: async () => nothing() }
