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
  const run = runs.find((each) => each.nodeId === nodeId && each.state === 'running')
  return run ? jobs.filter((job) => job.runId === run.id && goesOn(job)).toSorted((a, b) => Number(a.sentAt === null) - Number(b.sentAt === null)) : null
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

/** What became of Jobs without a Result. `which` is "The result" or "2 of 4 results". */
function whatBecame({ state, sentAt, reason }: Job, which: string, isOne: boolean): string {
  const because = reason ? `: ${reason}${/[.!?…]$/.test(reason) ? '' : '.'}` : '.'
  if (state === 'unclear') {
    const made = `It is not known whether Higgsfield made ${which.replace(/^The/, 'the')}${because}`
    return `${made} It may have cost credits, so HiggsFlow does not send it again. Look on Higgsfield’s site first.`
  }
  return sentAt === null ? `${which} ${isOne ? 'was' : 'were'} not sent${because}` : `${which} did not arrive${because}`
}

/**
 * What to say on a Node when Results of its newest Run did not arrive, also while it waits for others. `null` when there is nothing
 * to say.
 */
export function unfinished(runs: Run[], jobs: Job[], results: Pick<Result, 'runId'>[], nodeId: string): string | null {
  const run = runs.findLast((each) => each.nodeId === nodeId)
  if (!run || run.state === 'done') return null
  const isOver = run.state !== 'running'
  const again = isOver ? ['You can generate again.'] : []
  const alike = Map.groupBy(
    // Nobody goes on with those of an imported Run, whatever they are.
    jobs.filter((job) => job.runId === run.id && job.state !== 'arrived' && (isOver || !goesOn(job))),
    ({ state, sentAt, reason }) => JSON.stringify([state, sentAt === null, reason]),
  )
  if (alike.size) {
    const became = [...alike.values()].map((some) =>
      whatBecame(some[0]!, run.count === 1 ? 'The result' : `${some.length} of ${run.count} results`, some.length === 1))
    return [...became, ...again].join(' ')
  }
  // A Run from before there were Jobs.
  if (!isOver) return null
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
