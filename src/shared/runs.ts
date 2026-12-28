import type { Rows } from './changes'
import { sumOfCredits } from './credits'
import { isNoSetting, label } from './params'
import { doing, type ResultAction } from './resultRuns'

type Run = Rows['runs']
type Job = Rows['jobs']
type Result = Rows['results']

/** How many of the Results a Run asked for are not there. Results are never deleted while their Project exists. */
export const missingResults = (run: Pick<Run, 'id' | 'count'>, results: Pick<Result, 'runId'>[]): number =>
  Math.max(0, run.count - results.filter((result) => result.runId === run.id).length)

/** Whether a Result may still come of the Job. */
export const goesOn = ({ state }: Pick<Job, 'state'>): boolean => ['waiting', 'uploading', 'sending', 'accepted'].includes(state)

/** Whether it makes what the Node asks for. One that upscales a Result of the Node or removes its background does not. */
const isOfNode = (run: Run, nodeId: string): boolean => run.nodeId === nodeId && run.resultId === null

const sentFirst = (a: Job, b: Job): number => Number(a.sentAt === null) - Number(b.sentAt === null)

/** The one a Node speaks of. */
export const newestRun = (runs: Run[], nodeId: string): Run | undefined => runs.findLast((run) => isOfNode(run, nodeId))

/** The Jobs whose Results a Node is still waiting for, those first that were sent first. `null` when it is not generating. */
export function jobsGoingOn(runs: Run[], jobs: Job[], nodeId: string): Job[] | null {
  // There are two when the user recognised an unclear Job of an earlier one.
  const running = new Set(runs.filter((each) => isOfNode(each, nodeId) && each.state === 'running').map(({ id }) => id))
  return running.size ? jobs.filter((job) => running.has(job.runId) && goesOn(job)).toSorted(sentFirst) : null
}

/** The Jobs that go on to upscale Results or remove their backgrounds, of the Runs that are meant. */
export const actionsOnResults = (runs: Run[], jobs: Job[], isMeant: (run: Run) => boolean): { run: Run; job: Job; action: ResultAction }[] =>
  runs.filter((run) => run.state === 'running' && isMeant(run)).flatMap((run) => {
    const { action } = run
    return action === 'generate' ? [] : jobs.filter((job) => job.runId === run.id && goesOn(job)).map((job) => ({ run, job, action }))
  })

/** When the newest Run began that still goes on for a Node. `null` when it is not generating. */
export const generatingSince = (runs: Run[], nodeId: string): number | null =>
  runs.findLast((run) => isOfNode(run, nodeId) && run.state === 'running')?.startedAt ?? null

/** How many Results a Node is still waiting for, without those that will not come. `null` when it is not generating. */
export const waitingResults = (runs: Run[], jobs: Job[], nodeId: string): number | null => jobsGoingOn(runs, jobs, nodeId)?.length ?? null

/** What keeps Results of these Runs from arriving that Higgsfield may have made already. `null` if nothing does. */
export function heldUp(runs: Run[], jobs: Job[]): string | null {
  const running = new Set(runs.filter(({ state }) => state === 'running').map(({ id }) => id))
  const reasons = jobs.flatMap(({ runId, state, reason }) => (running.has(runId) && state === 'accepted' && reason ? [reason] : []))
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
 * Those of these Runs, or of the ones of a Node and its Results, that have unclear Jobs, oldest first, and what to say about each. The question stays until the user has answered it,
 * because they may have paid for something they do not have.
 */
export function unsettled(runs: Run[], jobs: Job[], nodeId?: string): { run: Run; jobs: Job[]; says: string }[] {
  return runs.filter((run) => nodeId === undefined || run.nodeId === nodeId).flatMap((run) => {
    const unclear = jobs.filter((job) => isUnsettled(run, job))
    if (!unclear.length) return []
    const said = aboutAlike(unclear, ({ reason }, count) =>
      `It is not known whether Higgsfield made ${run.count === 1 ? 'the result' : `${count} of ${run.count} results`}${because(reason)}`)
    return [{ run, jobs: unclear, says: [...aboutResult(run), ...said, 'HiggsFlow does not send it again, because it may have cost credits.'].join(' ') }]
  })
}

/** Why a Job is unclear that still waited in a backup. It may have been sent since the backup was made, at any time. */
export const SINCE_BACKUP = 'It still waited to be sent when the backup was made that you went back to.'

/** The Runs with unclear Jobs that nothing on the Board asks about: their Node is gone, and the Result they work on is gone too or in the Trash. */
export function askedInTrash(
  { nodes, results, runs, jobs }: { nodes: { id: string }[]; results: Pick<Result, 'id' | 'status'>[]; runs: Run[]; jobs: Job[] },
): Run[] {
  const unclear = new Set(jobs.flatMap(({ state, runId }) => (state === 'unclear' ? runId : [])))
  return runs.filter((run) => unclear.has(run.id) && !run.practice && !nodes.some(({ id }) => id === run.nodeId)
    && !results.some(({ id, status }) => id === run.resultId && status !== 'trashed'))
}

/** What an Agent is told beside it. */
export const ONLY_USER_SETTLES = 'Only the user can settle this: HiggsFlow shows them what Higgsfield has, on the Node, in the large view of the Result it works on, or beside the Trash if these are gone. Its result may still come then, so do not generate the same again before they have.'

/** Ends the reason of a Job whose file was given up. Higgsfield made it, so it is paid for and can be fetched again. */
export const GIVEN_UP = 'You find the result on Higgsfield’s site.'
export const isGivenUp = ({ state, higgsfieldId, reason }: Pick<Job, 'state' | 'higgsfieldId' | 'reason'>): boolean =>
  state === 'failed' && higgsfieldId !== null && reason !== null && reason.endsWith(GIVEN_UP)

/** What became of Jobs without a Result. `which` is "The result" or "2 of 4 results". */
function whatBecame({ sentAt, reason }: Job, which: string, isOne: boolean): string {
  return sentAt === null ? `${which} ${isOne ? 'was' : 'were'} not sent${because(reason)}` : `${which} did not arrive${because(reason)}`
}

/**
 * What to say on a Node when Results of its newest Run did not arrive, also while it waits for others. `null` when there is nothing
 * to say. What is unclear is not in it: see `unsettled`.
 */
export function unfinished(runs: Run[], jobs: Job[], results: Pick<Result, 'runId'>[], nodeId: string): string | null {
  const run = newestRun(runs, nodeId)
  return run ? missingOf(run, jobs, results, 'You can generate again.') : null
}

/**
 * The same about Runs that upscaled a Result or removed its background: the newest of each kind for each Result, until the Node
 * generated again.
 */
export function unfinishedActions(runs: Run[], jobs: Job[], results: Pick<Result, 'id' | 'runId' | 'status'>[]): { run: Run; says: string }[] {
  return runs.flatMap((run, index) => {
    if (run.resultId === null || results.find(({ id }) => id === run.resultId)?.status === 'trashed') return []
    const isOld = runs.slice(index + 1).some((later) => (later.resultId === null
      ? later.nodeId === run.nodeId : later.resultId === run.resultId && later.action === run.action))
    const says = isOld ? null : missingOf(run, jobs, results, 'You can try again.')
    return says === null ? [] : [{ run, says: [...aboutResult(run), says].join(' ') }]
  })
}

/** What is said first, so that nobody takes it for something about the Node. */
const aboutResult = ({ action, name }: Run): string[] => (action === 'generate' ? [] : [`${doing(action, name)}:`])

/** The Jobs of a Run that brought no Result and will bring none, without those that only the user can settle. */
const lostOf = (run: Run, jobs: Job[]): Job[] =>
  // Nobody goes on with those of an imported Run, whatever they are.
  jobs.filter((job) => job.runId === run.id && job.state !== 'arrived' && !isUnsettled(run, job) && (run.state !== 'running' || !goesOn(job)))

/** How many Results of a Run that is over would have to be generated again. */
export function notMade(run: Run, jobs: Job[], results: Pick<Result, 'runId'>[]): number {
  if (run.state === 'running' || run.state === 'done') return 0
  // A Run from before there were Jobs has none.
  return jobs.some(({ runId }) => runId === run.id) ? lostOf(run, jobs).filter((job) => !isGivenUp(job)).length : missingResults(run, results)
}

/** What to say about Results of a Run that did not arrive, or `null`. `ifOver` is said last if none are to come. */
function missingOf(run: Run, jobs: Job[], results: Pick<Result, 'runId'>[], ifOver: string): string | null {
  if (run.state === 'done') return null
  const isOver = run.state !== 'running'
  const ofRun = jobs.filter((job) => job.runId === run.id)
  const lost = lostOf(run, ofRun)
  const again = !isOver ? [] : lost.length && lost.every(isGivenUp) ? ['It can be fetched again, which takes no credits.'] : [ifOver]
  if (lost.length) {
    return [...aboutAlike(lost, (one, count) => whatBecame(one, run.count === 1 ? 'The result' : `${count} of ${run.count} results`, count === 1)), ...again].join(' ')
  }
  // A Run from before there were Jobs.
  if (!isOver || ofRun.length) return null
  const which = run.count === 1 ? 'the result' : `${missingResults(run, results)} of ${run.count} results`
  return [`Interrupted: HiggsFlow closed before ${which} arrived.`, ...again].join(' ')
}

/** What Higgsfield did not hand out of a Result that is there, in a sentence. `null` if that is nothing. */
export const lackingOf = ({ jobId }: Pick<Result, 'jobId'>, jobs: Pick<Job, 'id' | 'state' | 'reason'>[]): string | null =>
  jobs.find(({ id, state }) => id === jobId && state === 'arrived')?.reason ?? null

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
    if (isNoSetting(name) || value === null || value === '') return []
    if (typeof value === 'boolean') return [[label(name), value ? 'on' : 'off']]
    return typeof value === 'string' || typeof value === 'number' ? [[label(name), String(value)]] : []
  })
  return voice === null ? others : [['voice', nameOfVoice(voice) ?? 'not known here'], ...others]
}
