import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import { PROGRAM_NAMES } from '../shared/programs'
import type { ListedVoice } from '../core'
import { KINDS, type Kind, type Model, type ModelSummary } from '../shared/types'
import type { Programs } from './programs'

/**
 * Higgsfield's own CLI, and the only place that talks to it. The prototype must never spend credits, so this file only
 * calls `model list`, `model get` and `voices list`.
 */
const run = promisify(execFile)

const CLI = PROGRAM_NAMES.higgsfield

/** A call that brought no answer. The message is in Higgsfield's own words if it said something. */
export class CliFailure extends Error {
  /** The CLI's exit code. `null` if it did not come to an end by itself or could not be started: it cannot say what it did. */
  readonly exit: number | null

  constructor(exit: number | null, message: string, options?: ErrorOptions) {
    super(message, options)
    this.exit = exit
  }
}

function failureOf(error: unknown): CliFailure {
  const { code, killed, stderr, syscall } = error as { code?: number | string | null; killed?: boolean; stderr?: string; syscall?: string }
  const failed = (exit: number | null, message: string) => new CliFailure(exit, message, { cause: error })
  if (killed) return failed(null, `${CLI} did not answer in time.`)
  if (syscall?.startsWith('spawn')) return failed(null, `${CLI} could not be started.`)
  if (typeof code !== 'number') return failed(null, `${CLI} stopped before it had answered.`)
  // `Error: <what is wrong>`, then often `Hint: Run: higgsfield …`, which is for people in a terminal.
  const said = stderr?.replace(/^Hint: .*$/gm, '').replace(/^Error: /, '').trim()
  return failed(code, said || `${CLI} ended with code ${code}.`)
}

const notUnderstood = (cause?: unknown) => new CliFailure(0, `${CLI} gave an answer that HiggsFlow does not understand.`, { cause })

const cliModelSummary = z.object({ job_type: z.string(), display_name: z.string(), type: z.string() })

const cliModel = cliModelSummary.extend({
  params: z.array(z.object({
    name: z.string(),
    type: z.string(),
    default: z.unknown(),
    required: z.boolean(),
    enum: z.array(z.union([z.string(), z.number()])).optional(),
  })),
  rules: z.array(z.object({ cel: z.string(), message: z.string() })).default([]),
})

const voicePage = z.object({
  /** What to ask for the next page with. One that begins like this would be taken for a file or a flag. */
  cursor: z.string().regex(/^[^@-]/).nullish(),
  items: z.array(z.object({
    id: z.string(),
    name: z.string(),
    voice_type: z.string(),
    status: z.string().optional(),
    // Never seen for a voice (CLI 1.2.5). The CLI calls it so in its other lists that have something to preview.
    preview_url: z.string().nullish(),
  })),
})
/** What Higgsfield says of something it has not made, or not yet. Any other word may be new, and the voice fine. */
const NOT_READY = ['queued', 'in_progress', 'failed', 'canceled', 'nsfw']
/** The most it gives at once. */
const PAGE = '100'

const isMedia = (type: string): type is ModelSummary['kind'] => type !== 'text' && KINDS.includes(type as Kind)

/**
 * `programs` knows where the CLI is. A call may take `limit` milliseconds: the CLI has no limit of its own. If there is no CLI,
 * a call fails with the sentence of `programs`.
 */
export function higgsfieldCli(programs: Pick<Programs, 'toStart'>, limit = 30_000) {
  /**
   * Asks for an answer of this form. One in another form, or only half of one, is a failure too.
   *
   * Beware of arguments that somebody wrote: the CLI reads a value that begins with `@` as the name of a file and sends
   * what is in it. With a space before it, it stays a text.
   */
  async function ask<T>(form: z.ZodType<T>, ...args: string[]): Promise<T> {
    // In full: the short alias `higgs` used to be this project's old CLI.
    const { file, env } = await programs.toStart('higgsfield')
    const answer = run(file, [...args, '--json'], { env, timeout: limit, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 })
    // While its standard input is open, the CLI can wait forever for something to be typed.
    answer.child.stdin?.end()
    const { stdout } = await answer.catch((error: unknown) => { throw failureOf(error) })
    try {
      return form.parse(JSON.parse(stdout))
    } catch (error) {
      throw notUnderstood(error)
    }
  }

  return {
    async listModels(): Promise<ModelSummary[]> {
      const models = await ask(z.array(cliModelSummary), 'model', 'list')
      return models.flatMap(({ job_type: id, display_name: name, type }) => (isMedia(type) ? [{ id, name, kind: type }] : []))
    },

    async getModel(id: unknown): Promise<Model> {
      // The id becomes a command argument, so it must not look like a flag.
      if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.-]*$/i.test(id)) throw new Error('Not a model id')
      const model = await ask(cliModel, 'model', 'get', id)
      if (!isMedia(model.type)) throw new Error(`${id} makes ${model.type}, which has no node`)
      return { id, name: model.display_name, kind: model.type, params: model.params, rules: model.rules }
    },

    /** All voices, or a failure: with a part of them, the others would seem to be gone. */
    async listVoices(): Promise<ListedVoice[]> {
      const voices: ListedVoice[] = []
      const seen = new Set<string>()
      for (let cursor: string | null | undefined = ''; ;) {
        const page: z.infer<typeof voicePage> = await ask(voicePage, 'voices', 'list', '--size', PAGE, ...(cursor ? ['--cursor', cursor] : []))
        for (const { id, name, voice_type: type, status, preview_url: example } of page.items) {
          if (status && NOT_READY.includes(status)) continue
          voices.push({ id, name, type, example: example?.startsWith('https://') ? example : null })
        }
        cursor = page.cursor
        if (!cursor) return voices
        if (seen.has(cursor)) throw notUnderstood()
        seen.add(cursor)
      }
    },
  }
}
