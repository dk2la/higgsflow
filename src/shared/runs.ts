import type { Rows } from './changes'
import { sumOfCredits } from './credits'
import { isOfVoice, label } from './params'
import { isLinkedParam } from './ports'

type Run = Rows['runs']
type Job = Rows['jobs']
type Result = Rows['results']

/** How many of the Results a Run asked for are not there. Results are never deleted while their Project exists. */
export const missingResults = (run: Pick<Run, 'id' | 'count'>, results: Pick<Result, 'runId'>[]): number =>
  Math.max(0, run.count - results.filter((result) => result.runId === run.id).length)

/** Whether a Result may still come of the Job. */
export const goesOn = ({ state }: Pick<Job, 'state'>): boolean => ['waiting', 'uploading', 'sending', 'accepted'].includes(state)

/** The Jobs whose Results a Node is still waiting for, those first that were sent first. `null` when it is not generating. */
export function jobsGoingOn(runs: Run[], jobs: Job[], nodeId: string): Job[] | null {
  // There are two when the user recognised an unclear Job of an earlier one.
  const running = new Set(runs.filter((each) => each.nodeId === nodeId && each.state === 'running').map(({ id }) => id))
  return running.size ? jobs.filter((job) => running.has(job.runId) && goesOn(job)).toSorted((a, b) => Number(a.sentAt === null) - Number(b.sentAt === null)) : null
}

/** When the newest Run began that still goes on for a Node. `null` when it is not generating. */
export const generatingSince = (runs: Run[], nodeId: string): number | null =>
  runs.findLast((run) => run.nodeId === nodeId && run.state === 'running')?.startedAt ?? null

/** How many Results a Node is still waiting for, without those that will not come. `null` when it is not generating. */
export const waitingResults = (runs: Run[], jobs: Job[], nodeId: string): number | null => jobsGoingOn(runs, jobs, nodeId)?.length ?? null

/** What keeps Results from arriving that Higgsfield may have made already. `null` if nothing does. */
export function heldUp(runs: Run[], jobs: Job[], nodeId: string): string | null {
  const reasons = (jobsGoingOn(runs, jobs, nodeId) ?? []).flatMap(({ state, reason }) => (state === 'accepted' && reason ? [reason] : []))
  return reasons.length ? `${[...new Set(reasons)].join(' ')} Nothing is lost: HiggsFlow keeps trying.` : null
}

/**
 * The Credits a Project used. A Job counts from when it began to be sent, whatever becomes of it, because Higgsfield may have
 * charged for it. What was only practice does not count.
 */
export function creditsUsed(runs: Run[], jobs: Job[]): number {
  const real = new Map(runs.flatMap((run) => (run.practice ? [] : [[run.id, run.credits] as const])))
  return sumOfCredits(jobs.map(({ runId, sentAt }) => (sentAt === null ? 0 : real.get(runId) ?? 0)))
}

/** Why, behind a sentence that has no full stop yet. Higgsfield's own words often have none either. */
const because = (reason: string | null) => (reason ? `: ${reason}${/[.!?…]$/.test(reason) ? '' : '.'}` : '.')

/** One sentence about all Jobs with which the same happened. */
const aboutAlike = (jobs: Job[], say: (one: Job, count: number) => string): string[] =>
  [...Map.groupBy(jobs, ({ state, sentAt, reason }) => JSON.stringify([state, sentAt === null, reason])).values()].map((some) => say(some[0]!, some.length))

/** A Job of a Run that spent Credits, of which only the user can say what became. */
const isUnsettled = (run: Run, job: Job): boolean => job.runId === run.id && job.state === 'unclear' && !run.practice

/**
 * The Runs of a Node with unclear Jobs, oldest first, and what to say about each. The question stays until the user has answered it,
 * because they may have paid for something they do not have.
 */
export function unsettled(runs: Run[], jobs: Job[], nodeId: string): { run: Run; jobs: Job[]; says: string }[] {
  return runs.filter((run) => run.nodeId === nodeId).flatMap((run) => {
    const unclear = jobs.filter((job) => isUnsettled(run, job))
    if (!unclear.length) return []
    const said = aboutAlike(unclear, ({ reason }, count) =>
      `It is not known whether Higgsfield made ${run.count === 1 ? 'the result' : `${count} of ${run.count} results`}${because(reason)}`)
    return [{ run, jobs: unclear, says: [...said, 'HiggsFlow does not send it again, because it may have cost credits.'].join(' ') }]
  })
}

/** What an Agent is told beside it. */
export const ONLY_USER_SETTLES = 'Only the user can settle this: HiggsFlow shows them on the Node what Higgsfield has. Its result may still come then, so do not generate the same again before they have.'

/** What became of Jobs without a Result. `which` is "The result" or "2 of 4 results". */
function whatBecame({ sentAt, reason }: Job, which: string, isOne: boolean): string {
  return sentAt === null ? `${which} ${isOne ? 'was' : 'were'} not sent${because(reason)}` : `${which} did not arrive${because(reason)}`
}

/**
 * What to say on a Node when Results of its newest Run did not arrive, also while it waits for others. `null` when there is nothing
 * to say. What is unclear is not in it: see `unsettled`.
 */
export function unfinished(runs: Run[], jobs: Job[], results: Pick<Result, 'runId'>[], nodeId: string): string | null {
  const run = runs.findLast((each) => each.nodeId === nodeId)
  if (!run || run.state === 'done') return null
  const isOver = run.state !== 'running'
  const again = isOver ? ['You can generate again.'] : []
  const ofRun = jobs.filter((job) => job.runId === run.id)
  // Nobody goes on with those of an imported Run, whatever they are.
  const lost = ofRun.filter((job) => job.state !== 'arrived' && !isUnsettled(run, job) && (isOver || !goesOn(job)))
  if (lost.length) {
    return [...aboutAlike(lost, (one, count) => whatBecame(one, run.count === 1 ? 'The result' : `${count} of ${run.count} results`, count === 1)), ...again].join(' ')
  }
  // A Run from before there were Jobs.
  if (!isOver || ofRun.length) return null
  const which = run.count === 1 ? 'the result' : `${missingResults(run, results)} of ${run.count} results`
  return [`Interrupted: HiggsFlow closed before ${which} arrived.`, ...again].join(' ')
}

/** The id of the voice that spoke, which some Models take beside the text. */
export function voiceIn({ voice_id: id, dialogue }: Record<string, unknown>): string | null {
  const [first] = Array.isArray(dialogue) ? (dialogue as unknown[]) : []
  const found = id ?? (first as { voice_id?: unknown } | null | undefined)?.voice_id
  return typeof found === 'string' ? found : null
}

/**
 * The settings a Result was made with, to show them: names and values, without what came through Ports. `nameOfVoice` knows the
 * names of voices by their ids.
 */
export function shownSettings(settings: Record<string, unknown> | null, nameOfVoice: (id: string) => string | undefined): [name: string, value: string][] {
  const voice = voiceIn(settings ?? {})
  const others = Object.entries(settings ?? {}).flatMap(([name, value]): [string, string][] => {
    if (isLinkedParam(name) || isOfVoice(name) || name === 'folder_id' || value === null || value === '') return []
    if (typeof value === 'boolean') return [[label(name), value ? 'on' : 'off']]
    return typeof value === 'string' || typeof value === 'number' ? [[label(name), String(value)]] : []
  })
  return voice === null ? others : [['voice', nameOfVoice(voice) ?? 'not known here'], ...others]
}
