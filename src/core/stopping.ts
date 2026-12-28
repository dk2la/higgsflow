import type { Actor } from '../shared/changes'
import { Refusal } from './refusal'

/** Said to an Agent, whatever it asks for. */
const STOPPED = 'The user stopped you in HiggsFlow, so nothing you ask for is done. Do not try again or look for another way: tell them so, and wait until they say that you may go on.'

/** Why what waited for the user is declined, for an Agent that asks once it may go on. */
export const BEFORE_IT_WAS_DONE = 'The user stopped you before it was done.'

/** Tells whoever asked for something when the user stops them. */
export interface Stop {
  /** Its reason is the `Refusal` for the Agent. */
  signal: AbortSignal
  /** Resolves then. */
  come: Promise<void>
}

function newStop(): Stop & { now(): void } {
  const controller = new AbortController()
  const { signal } = controller
  const come = new Promise<void>((resolve) => { signal.addEventListener('abort', () => resolve(), { once: true }) })
  return { signal, come, now: () => controller.abort(new Refusal(STOPPED)) }
}

/** Nobody stops the user. */
const NEVER: Stop = newStop()

/**
 * Which Agents are stopped, by name. What was asked for holds on to the `Stop` there was then, so it is not done after all when the
 * Agent may continue meanwhile. This is not saved: whoever lets Agents in knows it at the next start.
 */
export class Stops {
  readonly #all = new Map<string, ReturnType<typeof newStop>>()

  of(actor: Actor): Stop {
    return actor.kind === 'user' ? NEVER : this.#of(actor.name)
  }

  stop(agent: string): void {
    this.#of(agent).now()
  }

  letContinue(agent: string): void {
    if (this.#all.get(agent)?.signal.aborted) this.#all.delete(agent)
  }

  #of(agent: string): ReturnType<typeof newStop> {
    let stop = this.#all.get(agent)
    if (!stop) this.#all.set(agent, (stop = newStop()))
    return stop
  }
}

/** What an Agent gets that was stopped before its Actions were done. */
export const refusedByStop = ({ signal }: Stop) => ({ ok: false as const, reason: (signal.reason as Refusal).message })
