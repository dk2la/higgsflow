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

/** How many Results a Node is still waiting for, without those that will not come. `null` when it is not generating. */
export function waitingResults(runs: Run[], jobs: Job[], nodeId: string): number | null {
  const run = runs.find((each) => each.nodeId === nodeId && each.state === 'running')
  return run ? jobs.filter(({ runId, state }) => runId === run.id && (state === 'waiting' || state === 'sending' || state === 'accepted')).length : null
}

/**
 * The Credits a Project used. A Job counts from when it began to be sent, whatever becomes of it, because Higgsfield may have
 * charged for it. What was only practice does not count.
 */
export function creditsUsed(runs: Run[], jobs: Job[]): number {
  const real = new Map(runs.flatMap((run) => (run.practice ? [] : [[run.id, run.credits] as const])))
  return sumOfCredits(jobs.map(({ runId, sentAt }) => (sentAt === null ? 0 : real.get(runId) ?? 0)))
}

/** What to say on a Node whose newest Run ended without all its Results. `null` when there is nothing to say. */
export function unfinished(runs: Run[], results: Result[], nodeId: string): string | null {
  const run = runs.findLast((each) => each.nodeId === nodeId)
  if (run?.state !== 'interrupted' && run?.state !== 'failed') return null
  const which = run.count === 1 ? 'the result' : `${missingResults(run, results)} of ${run.count} results`
  return run.state === 'interrupted'
    ? `Interrupted: HiggsFlow closed before ${which} arrived. You can generate again.`
    : `${run.count === 1 ? 'The result' : which} did not arrive. You can generate again.`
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
