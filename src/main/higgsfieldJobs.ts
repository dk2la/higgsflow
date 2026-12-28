import { z } from 'zod'
import type { RecentJob } from '../core'
import { label } from '../shared/params'
import type { MediaKind } from '../shared/types'
import type { CliFailure } from './higgsfield'

/** Reads what Higgsfield's CLI says about Jobs. Here is decided whether one was certainly not sent, which is about the user's money. */

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Where an answer may hold the id of a Job, or something that holds it. The first that does counts. */
const HOLD_ID = ['id', 'job_id', 'jobId', 'ids', 'job_ids', 'jobIds', 'job', 'jobs', 'data', 'result', 'results']

/**
 * The id in an answer to `generate create`, or `null` if there is none to be sure of. Its documentation only says "you get the job
 * IDs", and nobody has seen an answer here. So every likely form is read, and in any other case the Job is unclear.
 */
export const jobIdIn = (stdout: string): string | null => idIn(stdout, HOLD_ID)

/** The same for `upload create`. An entry of the list of uploads, which was seen, has its id in `id`. */
const HOLD_UPLOAD = ['id', 'media_id', 'mediaId', 'upload_id', 'uploadId', 'media', 'upload', 'item', 'items', 'data', 'result']

/** The id in an answer to `upload create`, or `null` if there is none to be sure of. */
export const uploadIdIn = (stdout: string): string | null => idIn(stdout, HOLD_UPLOAD)

function idIn(stdout: string, holdIt: string[]): string | null {
  const firstId = (said: unknown): string | null => {
    if (typeof said === 'string') return ID.test(said) ? said : null
    if (typeof said !== 'object' || said === null) return null
    const inside = Array.isArray(said) ? said : holdIt.map((name) => (said as Record<string, unknown>)[name])
    for (const each of inside) {
      const id = firstId(each)
      if (id) return id
    }
    return null
  }
  const text = stdout.trim()
  if (ID.test(text)) return text
  try {
    return firstId(JSON.parse(text))
  } catch {
    return null
  }
}

/** This could be about the Job that was just made, also if a file was named by the id of its Job. */
const UNKNOWN_JOB = /\bjob( was)? not found\b/i

/** Seen from `generate cost` for the id of no file. */
const UNKNOWN_FILE = /^(Image|Video|Audio|Media|Asset|File)( input)? not found\b/

/**
 * Whether the server refused a call because it does not know a file that was named in it. Then it made nothing. Only for a call
 * that named one: "404" does not say what was not found.
 */
export const isAboutFile = ({ exit, message }: CliFailure): boolean =>
  exit === 3 && !UNKNOWN_JOB.test(message) && (UNKNOWN_FILE.test(message) || /\(HTTP 404\)/.test(message))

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
  if (UNKNOWN_JOB.test(message)) return false
  return exit !== null && (Boolean(REFUSED[exit]?.test(message)) || (exit === 3 && UNKNOWN_FILE.test(message)))
}

export const REFUSED_CONTENT = 'Higgsfield refused the content. Change the text or the pictures: the same would be refused again.'

/** Sentences of the app for what Higgsfield says in its own way. Nobody has seen most of these words here: they are in its programs. */
const SENTENCES: [says: RegExp, sentence: string][] = [
  [/\(HTTP 402\)|not.enough.credits|credits.exhausted|out.of.credits|upgrade.plan/i, 'You do not have enough credits for it, or your plan does not include it.'],
  [/\(HTTP 429\)|rate limited/i, 'Higgsfield takes no more at the moment. Try again in a few minutes.'],
  // These two were seen for a price.
  [/does not support .*cost estimation/i, 'Higgsfield names no price for this model, and without one HiggsFlow does not generate.'],
  [/^Invalid types: (\w+) should be string, got (number|integer|boolean)/, 'Higgsfield’s CLI cannot pass on "$1" to this model, so it cannot be used. Choose another model.'],
  [/\bnsfw\b|ip_detected|content.policy|moderation/i, REFUSED_CONTENT],
]

/** What to tell the user: a sentence of the app if the problem is known, or else what Higgsfield said, without addresses. */
export function sentenceFor(words: string): string {
  for (const [says, sentence] of SENTENCES) {
    const found = says.exec(words)
    if (found) return sentence.replace('$1', label(found[1] ?? ''))
  }
  return words.replace(/https?:\/\/[^\s"'<>]+/gi, '…')
}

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
  id: z.string().regex(ID),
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
