import { isDeepStrictEqual } from 'node:util'
import type { Approval, ApprovalEnd, ApprovalState, AskedRun } from '../shared/approvals'
import type { ActingAgent } from '../shared/changes'
import { creditsFor, inCredits, sumOfCredits } from '../shared/credits'
import { taskOf } from '../shared/resultRuns'
import { nameOf } from './actions/board'
import { lostSince, type Overwritten } from './overwritten'
import { keyOfRun, type Plan, type PlannedRuns } from './prices'
import type { Kept } from './run'

/** What Actions of an Agent would do, as far as the user has to decide about it. */
export interface Wanted {
  about: Approval['about']
  project: Approval['project']
  /** With everything that goes into each. Only one with the same `key` can take the place of a Run. */
  runs: (AskedRun & { madeFrom: string; key: string })[]
  others: number
  /** What is in the files that are added, because the Runs may be made from them. */
  files: string[]
  /** What the Actions would overwrite or delete, as it was when the user was asked. */
  overwritten: Overwritten
}

export const creditsOf = ({ runs }: Wanted): number => sumOfCredits(runs.map(({ credits }) => credits))

/** The Runs that were planned, as the user hears of them. */
export const wantedRuns = (runs: PlannedRuns): Wanted['runs'] =>
  runs.begun.map(({ plan, each }) => ({
    nodeId: plan.nodeId, name: nameOf(plan), does: plan.resultId === null ? 'generate' as const : taskOf(plan.modelId), count: plan.count,
    credits: creditsFor(each, plan.count), madeFrom: madeFromOf(plan), key: keyOfRun(plan),
  }))
/** The Node may have got another Model meanwhile, or make more variants. */
const madeFromOf = ({ madeFrom, count }: Plan): string => JSON.stringify([madeFrom, count])

/**
 * Thrown when Actions of an Agent need the user's Approval: everything about them was checked, and nothing was done. `again` says
 * why the user has to decide anew after they had approved.
 */
export class ApprovalNeeded extends Error {
  readonly wanted: Wanted
  readonly again: string | null

  constructor(wanted: Wanted, again: string | null) {
    super('The user has to decide about this')
    this.wanted = wanted
    this.again = again
  }
}

/** Lets nothing through but what the user approved, for at most as many Credits. */
export function needApproved(wanted: Wanted, approved: Wanted | null): void {
  if (!approved) throw new ApprovalNeeded(wanted, null)
  const madeFrom = (each: Wanted) => [each.about, each.project.id, each.files, each.runs.map((run) => [run.key, run.madeFrom])]
  const [now, before] = [creditsOf(wanted), creditsOf(approved)]
  // The Actions are done already, so what somebody wrote in a Node meanwhile no longer shows in what the Run is made from.
  const lost = lostSince(wanted.overwritten, approved.overwritten)
  const again = [
    ...(isDeepStrictEqual(madeFrom(wanted), madeFrom(approved)) ? [] : ['What would be generated has changed since you were asked.']),
    ...(lost === null ? [] : [lost]),
    ...(now > before ? [`It takes ${inCredits(now)} now, not ${before}.`] : []),
  ]
  if (again.length) throw new ApprovalNeeded(wanted, again.join(' '))
}

/**
 * The same text for the same Actions with the same Runs, although each time other ids were given to what they make. What they would
 * overwrite may be another thing by then: the user was asked before that, so they are asked anew once they approve.
 */
function plain({ asked, wanted }: Pick<Request, 'asked' | 'wanted'>): string {
  const text = JSON.stringify([asked.map(({ action, input }) => [action, input]), { ...wanted, overwritten: null }])
  return asked.flatMap(({ ids }) => ids).reduce((rest, id, index) => rest.replaceAll(id, `made ${index}`), text)
}

/** Whether both are about Runs of the same Node or for the same Result, or about deleting the same Project. */
const overlap = (one: Wanted, other: Wanted): boolean =>
  one.about === 'deletion' || other.about === 'deletion'
    ? one.about === other.about && one.project.id === other.project.id
    : one.runs.some(({ key }) => other.runs.some((run) => run.key === key))

/** All conversations with one program have the same name, but each is asked about and stopped for itself. */
const isSameAsker = (one: ActingAgent, other: ActingAgent): boolean => one.name === other.name && one.conversation === other.conversation

/** Something an Agent asked for, and how it stands. */
export interface Request {
  agent: ActingAgent
  /** What to do once the user approves. */
  asked: Kept[]
  wanted: Wanted
  approval: Approval
  end: ApprovalEnd | null
  /** The one that took its place. */
  next?: Request
}

/** The Approvals since the app was opened. Nothing about them is saved: when the app closes, nothing of what waited was done. */
export class Approvals {
  readonly #all = new Map<string, Request>()
  readonly #listeners = new Set<(open: Approval[]) => void>()
  readonly #now: () => number

  constructor(now: () => number) {
    this.#now = now
  }

  /** What waits for the user or is being done now, in the order it was asked. */
  get open(): Approval[] {
    return [...this.#all.values()].flatMap(({ end, next, approval }) => (end || next ? [] : approval))
  }

  onChange(listener: (open: Approval[]) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * Asks the user, unless the same waits already. An Agent has one waiting Approval for each Node, and for each thing to do with a
   * Result, in the chat in each conversation: what it asked for before gives way to this.
   */
  ask(agent: ActingAgent, asked: Kept[], wanted: Wanted): Approval {
    return this.#ask(agent, asked, wanted, null)
  }

  /** `instead` is what the user approved, if they are asked `again` about that. */
  #ask(agent: ActingAgent, asked: Kept[], wanted: Wanted, again: string | null, instead?: Request): Approval {
    const own = [...this.#all.values()].filter((each) => each !== instead && !each.end && !each.next && isSameAsker(each.agent, agent))
    const same = own.find((each) => plain(each) === plain({ asked, wanted }))
    if (same) return same.approval
    const { about, project, runs, others } = wanted
    const approval: Approval = {
      id: crypto.randomUUID(), agent: agent.name, message: agent.message ?? null, about, project, runs: runs.map(({ nodeId, name, does, count, credits }) => ({ nodeId, name, does, count, credits })),
      results: runs.reduce((sum, { count }) => sum + count, 0), credits: creditsOf(wanted), others, again, askedAt: this.#now(), state: 'waiting',
    }
    this.#all.set(approval.id, { agent, asked, wanted, approval, end: null })
    for (const each of own) if (each.approval.state === 'waiting' && overlap(each.wanted, wanted)) each.next = this.#all.get(approval.id)!
    this.#tell()
    return approval
  }

  /** Asks the user once more about what they approved, because it became something else. */
  askAnew(request: Request, { wanted, again }: ApprovalNeeded): Approval {
    const approval = this.#ask(request.agent, request.asked, wanted, again, request)
    request.next = this.#all.get(approval.id)!
    this.#tell()
    return approval
  }

  /**
   * Has what the user approved wait once more, because nothing of it could be done and they can put right what stood in the way.
   * `again` says what. If the Agent asked for something else on one of the Nodes meanwhile, that takes its place. Gives what waits now.
   */
  waitAgain(request: Request, again: string): Approval {
    const { agent, wanted } = request
    const newer = [...this.#all.values()].find((each) =>
      each !== request && isSameAsker(each.agent, agent) && this.#waiting(each.approval.id) && overlap(each.wanted, wanted))
    if (newer) request.next = newer
    else request.approval = { ...request.approval, state: 'waiting', again }
    this.#tell()
    return (newer ?? request).approval
  }

  /**
   * How it stands with what this Agent asked for, or with what took its place. `null` if this Agent asked for nothing with this id
   * since the app was opened.
   */
  find(agent: ActingAgent, id: string): ApprovalState | null {
    let request = this.#all.get(id)
    if (!request || !isSameAsker(request.agent, agent)) return null
    while (request.next) request = request.next
    return { approval: request.approval, end: request.end }
  }

  /** The user does not agree. False if it does not wait any more. */
  decline(id: string, why: string | null): boolean {
    const request = this.#waiting(id)
    if (request) this.finish(request, { state: 'declined', why: why?.trim() || null })
    return request !== null
  }

  /** Takes what waits out of the user's hands to do it. `null` if it does not wait any more. */
  approve(id: string): Request | null {
    const request = this.#waiting(id)
    if (!request) return null
    request.approval = { ...request.approval, state: 'approved' }
    this.#tell()
    return request
  }

  /**
   * This Agent started Runs with these keys without asking, so what it asked about one of them before no longer waits: approving that
   * would start another Run. Whoever still asks for it is told of the `end` of these.
   */
  settle(agent: ActingAgent, keys: string[], end: ApprovalEnd): void {
    const old = [...this.#all.values()].filter(({ agent: other, approval: { id }, wanted }) =>
      isSameAsker(other, agent) && this.#waiting(id) && wanted.runs.some(({ key }) => keys.includes(key)))
    for (const each of old) this.finish(each, end)
  }

  #waiting(id: string): Request | null {
    const request = this.#all.get(id)
    return request && !request.end && !request.next && request.approval.state === 'waiting' ? request : null
  }

  finish(request: Request, end: ApprovalEnd): void {
    request.end = end
    // They may hold long texts.
    request.asked = []
    request.wanted = { ...request.wanted, overwritten: new Map() }
    this.#tell()
  }

  #tell(): void {
    const { open } = this
    for (const listener of this.#listeners) listener(open)
  }
}
