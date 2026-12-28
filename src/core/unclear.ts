import type { Rows } from '../shared/changes'
import type { FoundJob } from '../shared/foundJobs'
import { isEmpty } from '../shared/params'
import { takesAssets } from '../shared/ports'
import type { RecentJob, RecentJobs } from './generator'
import type { RowStore } from './rows'

/**
 * Finds the Jobs on Higgsfield that may be an unclear one. The app never decides that one is, not even if there is only one: it
 * shows them to the user. So one too many is better than one too few, and only a value that surely is another one speaks against a Job.
 */

/** How long before and after a Job was sent it may have been made, in milliseconds. The clock of the Mac may be wrong. */
export const AROUND = 15 * 60_000

export async function lookAmong(rows: RowStore, run: Rows['runs'], recent: Extract<RecentJobs, { jobs: unknown }>): Promise<{ found: (FoundJob & Pick<RecentJob, 'picture'>)[]; reachesBack: boolean }> {
  const unclear = (await rows.all('jobs', { runId: run.id, state: 'unclear' })).flatMap(({ id, sentAt }) => (sentAt === null ? [] : [{ id, sentAt }]))
  const taken = new Set((await rows.all('jobs')).map(({ higgsfieldId }) => higgsfieldId))
  const isOfModel = await sameModel(rows, run)
  const files = await sentFiles(rows, run.settings)
  const found = recent.jobs.flatMap((job) => {
    if (taken.has(job.id) || !isOfModel(job) || !hasValues(job, run.settings) || !hasFiles(job, files)) return []
    const [closest] = unclear.map(({ id, sentAt }) => ({ id, apart: Math.abs(job.madeAt - sentAt) })).toSorted((a, b) => a.apart - b.apart)
    if (!closest || closest.apart > AROUND) return []
    const { id, madeAt, state, picture } = job
    return [{ apart: closest.apart, found: { id, madeAt, state, picture, hasPicture: picture !== null, jobId: closest.id } }]
  })
  const oldest = Math.min(...recent.jobs.map(({ madeAt }) => madeAt))
  const first = Math.min(...unclear.map(({ sentAt }) => sentAt))
  return {
    found: found.toSorted((a, b) => a.apart - b.apart).map((each) => each.found),
    reachesBack: recent.isAll || oldest <= first - AROUND,
  }
}

/** Higgsfield can call the Model of a Job otherwise than in its list, for example with `_edit` behind it when a picture was given. */
async function sameModel(rows: RowStore, { modelId, modelName }: Rows['runs']): Promise<(job: RecentJob) => boolean> {
  const known = new Set((await rows.all('models')).map(({ id }) => id))
  return (job) => job.modelId === modelId || (!known.has(job.modelId) && (job.modelId.startsWith(`${modelId}_`) || job.modelName === modelName))
}

/** Whether nothing speaks against it that Higgsfield says of the values that were sent. */
function hasValues(job: RecentJob, sent: Record<string, unknown>): boolean {
  return Object.entries(sent).every(([name, value]) => {
    if (isEmpty(value) || takesAssets(name)) return true
    return name === 'prompt' ? hasPrompt(job.values, String(value)) : isAlike(name, value, job.values[name])
  })
}

/** Without what the app puts in front of some texts (`asPrompt`), and what somebody may have done to spaces and accents. */
const plain = (text: string): string => text.normalize('NFC').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim()

/** Some Models have the text improved first, and do not always say what it was before. */
function hasPrompt({ prompt, original_prompt: original, enhanced_prompt: enhanced, enhance_prompt: isImproved }: RecentJob['values'], sent: string): boolean {
  const said = [prompt, original].filter((text) => typeof text === 'string' && text !== '') as string[]
  if (!said.length || said.some((text) => plain(text) === plain(sent))) return true
  return isEmpty(original) && (isImproved === true || !isEmpty(enhanced))
}

/** The same for every way to write a number, or yes and no. */
function plainValue(value: unknown): string | number | boolean | null {
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value !== 'string') return null
  const text = plain(value).toLowerCase()
  if (text === 'true' || text === 'on') return true
  if (text === 'false' || text === 'off') return false
  return text !== '' && Number.isFinite(Number(text)) ? Number(text) : text
}

/** Whether a value could be what was sent. If the two are not of the same sort, such as a text and a list, nobody can tell. */
function isAlike(name: string, sent: unknown, said: unknown): boolean {
  // It chose for itself, and may say what.
  if (sent === 'auto' || (name === 'seed' && Number(sent) <= 0)) return true
  const [ours, theirs] = [plainValue(sent), plainValue(said)]
  return ours === null || theirs === null || theirs === '' || typeof ours !== typeof theirs || ours === theirs
}

/** For each file that was sent, the ids under which Higgsfield may know it, as far as the app knows them. */
async function sentFiles(rows: RowStore, sent: Record<string, unknown>): Promise<string[][]> {
  const results = Object.entries(sent).flatMap(([name, value]) => (takesAssets(name) && !isEmpty(value) ? [value].flat().map(String) : []))
  return Promise.all(results.map(async (id) => {
    const jobId = (await rows.get('results', id))?.jobId
    const job = jobId ? await rows.get('jobs', jobId) : null
    return job?.higgsfieldId ? [job.higgsfieldId] : []
  }))
}

/** One made without files is not the one with them, nor the other way round, unless Higgsfield does not say which. */
function hasFiles(job: RecentJob, sent: string[][]): boolean {
  if (!sent.length || !job.files.length) return !job.files.length
  return sent.every((ids) => !ids.length || ids.some((id) => job.files.includes(id)))
}
