import { z } from 'zod'
import type { RecentJob } from '../core'
import type { MediaKind } from '../shared/types'
import type { CliFailure } from './higgsfield'

/** Reads what Higgsfield's CLI says about Jobs. Here is decided whether one was certainly not sent, which is about the user's money. */

const JOB_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Where an answer may hold the id of a Job, or something that holds it. The first that does counts. */
const HOLD_ID = ['id', 'job_id', 'jobId', 'ids', 'job_ids', 'jobIds', 'job', 'jobs', 'data', 'result', 'results']

/**
 * The id in an answer to `generate create`, or `null` if there is none to be sure of. Its documentation only says "you get the job
 * IDs", and nobody has seen an answer here. So every likely form is read, and in any other case the Job is unclear.
 */
export function jobIdIn(stdout: string): string | null {
  const text = stdout.trim()
  if (JOB_ID.test(text)) return text
  try {
    return firstId(JSON.parse(text))
  } catch {
    return null
  }
}

function firstId(said: unknown): string | null {
  if (typeof said === 'string') return JOB_ID.test(said) ? said : null
  if (typeof said !== 'object' || said === null) return null
  const inside = Array.isArray(said) ? said : HOLD_ID.map((name) => (said as Record<string, unknown>)[name])
  for (const each of inside) {
    const id = firstId(each)
    if (id) return id
  }
  return null
}

/** How the CLI says that a Job was refused before anything was made, by its exit code. */
const REFUSED: Record<number, RegExp> = {
  // The command line itself.
  1: /^unknown (flag|shorthand flag|command)\b/,
  // A crash of the CLI has the same code, so the words have to fit too.
  2: /^(Not authenticated|Session expired)\./,
  // Refused by the server. Not here: 5xx, 408 and a lost connection, after which it may have made something all the same.
  3: /\(HTTP (400|401|402|403|404|413|415|422|429)\)|^[\w.]+: (Input should|String should|List should|Field required|Value error)|^higgsfield: (rate limited|forbidden|unauthorized)|not.enough.credits|credits.exhausted|out.of.credits|upgrade.plan/i,
  // Found out by the CLI, before it asked the server.
  4: /^(No workspace selected|Selected workspace was not found|No model with job_type|Missing required params|Invalid values|Invalid types|Unknown params|Media ".*" is neither|Failed to read )/,
}

/**
 * Whether it is certain that a call of `generate create` that failed made nothing. Only what is known to be a refusal counts, and
 * everything else is unclear: a mistake here lets the user pay a second time for something they have already.
 */
export function isRefused({ neverStarted, exit, message }: CliFailure): boolean {
  if (neverStarted || /below the minimum supported version/i.test(message)) return true
  return exit !== null && Boolean(REFUSED[exit]?.test(message))
}

export const REFUSED_CONTENT = 'Higgsfield refused the content. Change the text or the pictures: the same would be refused again.'

/** Sentences of the app for what Higgsfield says in its own way. Nobody has seen these words here: they are in its programs. */
const SENTENCES: [says: RegExp, sentence: string][] = [
  [/\(HTTP 402\)|not.enough.credits|credits.exhausted|out.of.credits|upgrade.plan/i, 'You do not have enough credits for it, or your plan does not include it.'],
  [/\(HTTP 429\)|rate limited/i, 'Higgsfield takes no more at the moment. Try again in a few minutes.'],
  [/\bnsfw\b|ip_detected|content.policy|moderation/i, REFUSED_CONTENT],
]

/** What to tell the user: a sentence of the app if the problem is known, or else what Higgsfield said, without addresses. */
export const sentenceFor = (words: string): string =>
  SENTENCES.find(([says]) => says.test(words))?.[1] ?? words.replace(/https?:\/\/[^\s"'<>]+/gi, '…')

/** What `generate get` says about a Job, as far as the app needs it. It has no reason for one that failed. */
export const cliJob = z.object({ status: z.string(), result_url: z.string().nullish() })

/** The ends without a Result. Any other word than these and `completed` means that the Job goes on. */
export const ENDS = new Map([
  ['failed', 'Higgsfield could not make it, and does not say why.'],
  ['nsfw', REFUSED_CONTENT],
  // It showed a person, a figure or a brand that belongs to somebody.
  ['ip_detected', REFUSED_CONTENT],
  ...['canceled', 'cancelled', 'rejected'].map((status) => [status, 'Higgsfield stopped it before it was finished.'] as const),
])

/** What `generate list` says about a Job. Without its id, Model and time it is of no use, and everything else may be missing. */
export const cliListedJob = cliJob.extend({
  id: z.string().regex(JOB_ID),
  job_type: z.string(),
  display_name: z.string().catch(''),
  // It counts in millionths of a second.
  created_at: z.string().transform((time) => Date.parse(time)).pipe(z.number()),
  params: z.record(z.string(), z.unknown()).catch({}),
  min_result_url: z.string().nullish(),
  thumbnail_url: z.string().nullish(),
})

/** Where Higgsfield keeps the files a Job was made from, whatever Ports they came through. */
const usedFiles = z.array(z.object({ data: z.object({ id: z.string() }) })).catch([])

export function recentJob(
  { id, job_type: modelId, display_name: modelName, created_at: madeAt, status, params: values, result_url: result, min_result_url: small, thumbnail_url: still }: z.infer<typeof cliListedJob>,
  kind: MediaKind,
): RecentJob {
  const picture = small ?? still ?? (kind === 'image' ? result : null)
  return {
    id, modelId, modelName, madeAt, values, files: usedFiles.parse(values.medias).map(({ data }) => data.id),
    state: ENDS.has(status) ? 'ended' : status === 'completed' ? 'finished' : 'goes on',
    picture: picture?.startsWith('https://') ? picture : null,
  }
}
