import { execFile, type ChildProcess } from 'node:child_process'
import { statSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { z } from 'zod'
import { Refusal, Unclear, UnknownFile, type FilesOfOrder, type Following, type ListedVoice, type Made, type Order, type RecentJobs } from '../core'
import { charactersIn, textTooLong } from '../shared/combinations'
import { label } from '../shared/params'
import type { Price } from '../shared/credits'
import { PROBLEM_NAMES, type HiggsfieldProblem, type HiggsfieldState } from '../shared/higgsfield'
import { takesAssets } from '../shared/ports'
import { PROGRAM_NAMES } from '../shared/programs'
import { KINDS, type Kind, type MediaKind, type Model, type ModelSummary } from '../shared/types'
import {
  addressOf3d, cliJob, cliListedJob, ENDS, filesOf3d, isAboutFile, isRefused, jobIdIn, recentJob, sentenceFor, uploadIdIn,
} from './higgsfieldJobs'
import { ProgramMissing, type Programs } from './programs'

/** Higgsfield's own CLI, and the only place that talks to it. Only `send` spends Credits. */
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

  /** Nothing was sent then. */
  get neverStarted(): boolean {
    return Boolean((this.cause as { syscall?: string } | undefined)?.syscall?.startsWith('spawn'))
  }
}

function failureOf(error: unknown): CliFailure {
  const { code, killed, stderr, syscall } = error as { code?: number | string | null; killed?: boolean; stderr?: string; syscall?: string }
  const failed = (exit: number | null, message: string) => new CliFailure(exit, message, { cause: error })
  if (killed) return failed(null, `${CLI} did not answer in time.`)
  if (code === 'E2BIG') return failed(null, 'The text is too long to be sent.')
  if (syscall?.startsWith('spawn')) return failed(null, `${CLI} could not be started.`)
  if (typeof code !== 'number') return failed(null, `${CLI} stopped before it had answered.`)
  // `Error: <what is wrong>`, then often `Hint: Run: higgsfield …`, which is for people in a terminal.
  const said = stderr?.replace(/^Hint: .*$/gm, '').replace(/^Error: /, '').trim()
  return failed(code, said || `${CLI} ended with code ${code}.`)
}

const notUnderstood = (cause?: unknown) => new CliFailure(0, `${CLI} gave an answer that HiggsFlow does not understand.`, { cause })

/** HiggsFlow was tested with the first version. Before the second it expects no surprises. CONTRIBUTING.md says when to raise them. */
const TESTED = { from: '1.2.5', before: '1.3.0' }

const isOlder = (version: string, than: string) => version.localeCompare(than, 'en', { numeric: true }) < 0

/** One that does not say its number is nothing that was tested either. */
function versionIn(says: string): Pick<HiggsfieldState, 'version' | 'untested'> {
  const version = /^higgsfield (\d+\.\d+\.\d+)/.exec(says)?.[1] ?? null
  if (version === null || !isOlder(version, TESTED.before)) return { version, untested: 'newer' }
  return { version, untested: isOlder(version, TESTED.from) ? 'older' : null }
}

/** In Higgsfield's words, for when only its list of workspaces shows it. */
const NO_WORKSPACE: HiggsfieldProblem = { kind: 'no-workspace', words: 'No workspace selected.' }

/**
 * What a failed call says about the state of Higgsfield. `other` if that is not known to be the reason: the words are then all
 * there is to show. Being signed out goes by the exit code, because its words can be those of a missing connection.
 */
export function problemOf(error: unknown): HiggsfieldProblem {
  const words = error instanceof Error ? error.message : String(error)
  const kind = (): HiggsfieldProblem['kind'] => {
    if (error instanceof ProgramMissing) return error.chosen === null ? 'no-cli' : 'cli-moved'
    if (!(error instanceof CliFailure)) return 'other'
    if (error.neverStarted) return (error.cause as { code?: unknown }).code === 'E2BIG' ? 'other' : 'no-cli'
    if (/below the minimum supported version/i.test(words)) return 'too-old'
    if (error.exit === 2) return 'signed-out'
    if (error.exit === 3 && /no response received|API request failed\./i.test(words)) return 'no-connection'
    if (error.exit === 4 && /^(No workspace selected|Selected workspace was not found)/.test(words)) return 'no-workspace'
    return 'other'
  }
  return { kind: kind(), words }
}

/** What to tell the user about a failed call. */
function sentenceAbout(error: unknown): string {
  const { kind, words } = problemOf(error)
  return kind === 'other' ? sentenceFor(words) : `${PROBLEM_NAMES[kind]}.`
}

/** The kinds of Jobs that can be listed by themselves. */
const ONLY: Partial<Record<MediaKind, string>> = { image: '--image', video: '--video', audio: '--audio' }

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

const cliWorkspace = z.object({
  id: z.string(), name: z.string().nullable(), plan_type: z.string().nullish(), is_selected: z.boolean(),
  // Nobody has to sign in anew only because this is not understood.
  credits: z.number().nullish().catch(null),
})

/** It becomes a command argument, so it must not look like a flag. */
const isPlainId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9_.-]*$/i.test(id)

const cliCost = z.object({ credits: z.number().nonnegative() })

/** The id of no file. Higgsfield names a price for it as for any other, without looking for the file. */
const NO_FILE = '00000000-0000-4000-8000-000000000000'

/** One that begins with `@` the CLI would read as the name of a file, and send what is in it. */
const notAFile = (value: string): string => (value.startsWith('@') ? ` ${value}` : value)

/**
 * A prompt the CLI takes as it is. One that is a number, `true` or JSON it would read as that, and Higgsfield refuses anything but
 * a text. A space in front is enough, except before JSON, where a space of no width does it.
 */
function asPrompt(value: string): string {
  if (/^([-+.\d]\S*|true|false|null|nan|inf|infinity)$/i.test(value)) return ` ${value}`
  if (/^\s*[[{]/.test(value)) {
    try {
      JSON.parse(value)
      return `\u200b${value}`
    } catch { /* Only a text that begins like JSON. */ }
  }
  return notAFile(value)
}

/** Whether the CLI could take this for the place of a file. */
const namesFile = (value: string): boolean => /^(~\/|file:)/.test(value) || Boolean(statSync(value, { throwIfNoEntry: false })?.isFile())

/** The same for everything in a value, except what is only text: the lines of a dialogue. */
const holdsFile = (value: unknown): boolean => {
  if (typeof value === 'string') return namesFile(value)
  return typeof value === 'object' && value !== null && Object.entries(value).some(([name, each]) => name !== 'text' && holdsFile(each))
}

/** Ports for which the CLI wants an object that holds the id of the file. For all others it makes one by itself. */
const FILE_OBJECTS = new Set(['input_video', 'location_image', 'character_images'])

/**
 * The values of a Job as arguments. `idOf` gives the id under which Higgsfield knows the file of a Result: the CLI would upload
 * every file whose place it is given, and anybody may have written a setting. So one that names a file is refused.
 */
function argumentsOf(settings: Order['settings'], idOf: (resultId: string) => string): string[] {
  return Object.entries(settings).flatMap(([name, value]) => {
    const flag = `--${name}`
    if (value === null || value === undefined || (value === '' && name !== 'prompt')) return []
    if (Array.isArray(value) && !value.length) return []
    if (takesAssets(name)) {
      const ids = [value].flat().map((id) => idOf(String(id)))
      if (!FILE_OBJECTS.has(name)) return ids.flatMap((id) => [flag, id])
      const files = ids.map((id) => ({ id }))
      return [flag, JSON.stringify(Array.isArray(value) ? files : files[0])]
    }
    if (name !== 'prompt' && holdsFile(value)) {
      throw new Refusal(`"${label(name)}" names a file on this Mac, which ${CLI} would send to Higgsfield. Change it.`)
    }
    if (typeof value === 'object') return [flag, JSON.stringify(value)]
    return [flag, name === 'prompt' ? asPrompt(String(value)) : notAFile(String(value))]
  })
}

/** For `argumentsOf`: the ids Higgsfield has for these files, and the addresses of 3D models. */
const idIn = (files: FilesOfOrder) => (resultId: string): string => {
  const file = files.get(resultId)
  if (!file) throw new Refusal('A file it is to be made from is not on Higgsfield.')
  return file.address ?? file.id
}

/** What the server says of a text that is too long, and how many characters fit. Not every Model says that in its description. */
const TOO_LONG = /^(prompt|dialogue\.0\.text): String should have at most (\d+) characters?/

/** What to tell the user then, with how much it is over. `null` for a failure that is about something else. */
function tooLongIn(error: unknown, { model, settings }: Order): string | null {
  const [, name, most] = (error instanceof CliFailure && TOO_LONG.exec(error.message)) || []
  // As it was sent, because that is what the server counted.
  const text = name === 'prompt' ? asPrompt(String(settings.prompt)) : (settings.dialogue as { text: string }[] | undefined)?.[0]?.text
  const has = name && text ? charactersIn(text) : 0
  return has > Number(most) ? textTooLong(model, has, Number(most)) : null
}

/** What to tell the user about a failed question about a Job. */
const sentenceAboutJob = (error: unknown): string => (error instanceof CliFailure && error.message.startsWith('Job not found')
  ? 'Higgsfield does not find it. It may belong to another account or workspace.'
  : sentenceAbout(error))

/** Whether this can be because the Model looks into a file before it names a price, and `NO_FILE` is none. */
const looksIntoFiles = (error: unknown): boolean => error instanceof CliFailure && /HTTP 5\d\d|not found/i.test(error.message)

/** Why there is no price for a file that Higgsfield does not have. If its server broke, that may be the reason, too. */
const withoutFiles = (words: string): string => (/not found/i.test(words)
  ? 'Higgsfield names no price for this model before it has the files, and HiggsFlow does not send yours only to ask. With what Higgsfield generated itself it works.'
  : `${sentenceFor(words)}. It may need the files themselves, which HiggsFlow does not send only to ask.`)

const isMedia = (type: string): type is ModelSummary['kind'] => type !== 'text' && KINDS.includes(type as Kind)

/** Generous: when the CLI is ended before it answered, nobody knows whether the Job was taken. */
const TIME_TO_SEND = 3 * 60_000
/** A long video on a slow connection. */
const TIME_TO_UPLOAD = 60 * 60_000

/** Between two questions about the same Job, in milliseconds. A picture takes from a few seconds to some minutes. */
const FIRST_PAUSE = 2000
const LONGEST_PAUSE = 45_000

/** Long enough to look for a password, or to make an account. */
const TIME_TO_SIGN_IN = 10 * 60_000

/**
 * `programs` knows where the CLI is. A call may take `limit` milliseconds: the CLI has no limit of its own. Signing in takes
 * longer, because the user does it, and so does sending a Job or a file. If there is no CLI, a call fails with the `ProgramMissing` of `programs`.
 */
export function higgsfieldCli(
  programs: Pick<Programs, 'toStart'>, limit = 30_000, timeToSignIn = TIME_TO_SIGN_IN,
  { timeToSend = TIME_TO_SEND, timeToUpload = TIME_TO_UPLOAD, firstPause = FIRST_PAUSE, longestPause = LONGEST_PAUSE } = {},
) {
  /** Gives what the CLI prints. `stop` ends it before it is done. */
  async function call(args: string[], { timeout = limit, stop }: { timeout?: number; stop?: AbortSignal | undefined } = {}): Promise<string> {
    // In full: the short alias `higgs` used to be this project's old CLI.
    const { file, env } = await programs.toStart('higgsfield')
    stop?.throwIfAborted()
    let child: ChildProcess | undefined
    // Given to `execFile`, the signal would only ask the CLI to end, whatever `killSignal` says.
    const end = () => { child?.kill('SIGKILL') }
    stop?.addEventListener('abort', end)
    try {
      // From here on every failure is a `CliFailure`, also one to start it, so any other means that it was not started.
      const answer = run(file, args, { env, timeout, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 })
      child = answer.child
      // While its standard input is open, the CLI can wait forever for something to be typed.
      child.stdin?.end()
      return (await answer).stdout
    } catch (error) {
      throw failureOf(error)
    } finally {
      stop?.removeEventListener('abort', end)
    }
  }

  /**
   * Asks for an answer of this form. One in another form, or only half of one, is a failure too.
   *
   * Beware of arguments that somebody wrote: the CLI reads a value that begins with `@` as the name of a file and sends
   * what is in it. With a space before it, it stays a text.
   */
  const ask = <T>(form: z.ZodType<T>, ...args: string[]): Promise<T> => askUntil(undefined, form, ...args)

  async function askUntil<T>(stop: AbortSignal | undefined, form: z.ZodType<T>, ...args: string[]): Promise<T> {
    const stdout = await call([...args, '--json'], { stop })
    try {
      return form.parse(JSON.parse(stdout))
    } catch (error) {
      throw notUnderstood(error)
    }
  }

  async function getModel(id: unknown): Promise<Model> {
    if (!isPlainId(id)) throw new Error('Not a model id')
    const model = await ask(cliModel, 'model', 'get', id)
    if (!isMedia(model.type)) throw new Error(`${id} makes ${model.type}, which has no node`)
    return { id, name: model.display_name, kind: model.type, params: model.params, rules: model.rules }
  }

  /** Whether the CLI refused a Job by a rule of its Model, which it does before it asks the server. It says so in the words of the rule. */
  const breaksRule = async ({ exit, message }: CliFailure, modelId: string): Promise<boolean> =>
    exit === 4 && getModel(modelId).then(({ rules }) => rules.some((rule) => rule.message && message.includes(rule.message)), () => false)

  /** The workspace that pays. */
  const chosenWorkspace = async () => (await ask(z.array(cliWorkspace), 'workspace', 'list')).find((workspace) => workspace.is_selected)

  return {
    /** Whether the app can work with Higgsfield now, and if not, why. Never fails, and takes up to `limit`. */
    async state(): Promise<HiggsfieldState> {
      // Two calls tell everything. The list also comes when no workspace is chosen, and the version without a connection.
      const [says, workspaces] = await Promise.allSettled([call(['version']), ask(z.array(cliWorkspace), 'workspace', 'list')])
      const answered = workspaces.status === 'fulfilled' ? workspaces.value : []
      const nothingChosen = answered.some((workspace) => workspace.is_selected) ? null : NO_WORKSPACE
      return {
        problem: workspaces.status === 'fulfilled' ? nothingChosen : problemOf(workspaces.reason),
        ...(says.status === 'fulfilled' ? versionIn(says.value) : { version: null, untested: null }),
        workspaces: answered.map(({ id, name, plan_type: plan, credits, is_selected: chosen }) => (
          { id, name, plan: plan ?? null, credits: credits ?? null, chosen }
        )),
      }
    },

    /**
     * Starts the CLI's own sign-in, which opens the browser and ends when the user is done there, and `stop` ends it before. It
     * is not asked for JSON, which could hold the token, and what it prints goes nowhere: `state` tells whether it worked.
     */
    async signIn(stop?: AbortSignal): Promise<void> {
      await call(['auth', 'login'], { timeout: timeToSignIn, stop })
    },

    /** The CLI remembers it, so it also applies where the user calls it in a terminal. */
    async chooseWorkspace(id: unknown): Promise<void> {
      if (!isPlainId(id)) throw new Error('Not a workspace')
      await call(['workspace', 'set', id])
    },

    /**
     * What one Job takes, or why that is not known. Uploads nothing: `NO_FILE` stands in for every file of the user. A few Models
     * look into the files before they name a price. For those `known` gives the ids of the files, if Higgsfield has all of them.
     */
    async price(order: Order, known: () => Promise<FilesOfOrder | null>): Promise<Price> {
      const { model, settings } = order
      let hasFiles = false
      let hasTheirs = false
      const noFile = () => { hasFiles = true; return NO_FILE }
      const cost = (idOf: (resultId: string) => string) => ask(cliCost, 'generate', 'cost', model.id, ...argumentsOf(settings, idOf))
      try {
        if (!isPlainId(model.id)) throw new Error('Not a model id')
        return await cost(noFile).catch(async (error: unknown) => {
          const files = hasFiles && looksIntoFiles(error) ? await known() : null
          if (!files) throw error
          hasTheirs = true
          return cost(idIn(files))
        })
      } catch (error) {
        if (error instanceof Refusal) return { unknown: error.message }
        const { kind, words } = problemOf(error)
        if (kind !== 'other') return { unknown: `${PROBLEM_NAMES[kind]}.`, problem: kind }
        const tooLong = tooLongIn(error, order)
        if (tooLong) return { unknown: tooLong }
        return { unknown: hasFiles && !hasTheirs && looksIntoFiles(error) ? withoutFiles(words) : sentenceFor(words) }
      }
    },

    /** What is left in the chosen workspace, or `null` if Higgsfield does not say. */
    async creditsLeft(): Promise<number | null> {
      return (await chosenWorkspace())?.credits ?? null
    },

    /** The id of the chosen workspace. Rejects with a `Refusal` if there is none or it is not known. */
    async workspace(): Promise<string> {
      const chosen = await chosenWorkspace().catch((error: unknown) => { throw new Refusal(sentenceAbout(error), { cause: error }) })
      if (!chosen) throw new Refusal(`${PROBLEM_NAMES['no-workspace']}.`)
      return chosen.id
    },

    /**
     * Gives Higgsfield a file of the user and gives the id it has there. Takes no Credits. Rejects with a `Refusal` if it is not
     * known to be there, and it can then be uploaded again. `stop` ends it before it is done.
     */
    async upload(path: string, stop: AbortSignal): Promise<{ id: string }> {
      try {
        const id = uploadIdIn(await call(['upload', 'create', path, '--json'], { timeout: timeToUpload, stop }))
        if (!id) throw notUnderstood()
        return { id }
      } catch (error) {
        throw new Refusal(sentenceAbout(error), { cause: error })
      }
    },

    /**
     * Sends one Job and gives Higgsfield's id for it. This spends Credits. Rejects with a `Refusal` if it is certain that nothing
     * was made, and in every other case with an `Unclear`: then it must not be sent again. With an `UnknownFile` nothing was made
     * either, because Higgsfield does not know one of the `files`.
     */
    async send(order: Order, files: FilesOfOrder): Promise<{ id: string }> {
      const { model, settings } = order
      try {
        if (!isPlainId(model.id)) throw new Refusal(`"${model.name}" is no Model that Higgsfield has.`)
        const values = argumentsOf(settings, idIn(files))
        const id = jobIdIn(await call(['generate', 'create', model.id, ...values, '--json'], { timeout: timeToSend }))
        if (!id) throw new CliFailure(0, `${CLI} gave an answer that HiggsFlow does not understand.`)
        return { id }
      } catch (error) {
        if (error instanceof Refusal) throw error
        // If it named the Job, that was taken, whatever happened afterwards.
        const id = error instanceof CliFailure && error.exit !== 0 ? jobIdIn(String((error.cause as { stdout?: unknown }).stdout ?? '')) : null
        if (id) return { id }
        const sentence = tooLongIn(error, order) ?? sentenceAbout(error)
        if (!(error instanceof CliFailure)) throw new Refusal(sentence, { cause: error })
        if (files.size && isAboutFile(error)) throw new UnknownFile(sentence, { cause: error })
        if (isRefused(error) || await breaksRule(error, model.id)) throw new Refusal(sentence, { cause: error })
        throw new Unclear(sentence, { cause: error })
      }
    },

    /**
     * Waits for the end of a Job, however long that takes: only Higgsfield knows it, and the Job is paid for. Tells `held` what is in
     * the way, or `null` when nothing is. Spends nothing.
     */
    async follow(id: string, { model }: Order, { signal, held }: Following): Promise<Made> {
      if (!isPlainId(id)) throw new Error('Not the id of a Job')
      for (let pause = firstPause; ; pause = Math.min(pause * 1.5, longestPause)) {
        try {
          const job = await askUntil(signal, cliJob, 'generate', 'get', id)
          const { status } = job
          const end = ENDS.get(status)
          if (end) throw new Refusal(end)
          const src = model.kind === '3d' ? filesOf3d(job) : job.result_url
          if (status === 'completed' && src?.length) return { src, seed: 0 }
          held(status === 'completed' ? 'Higgsfield has finished it, but does not say where it is.' : null)
        } catch (error) {
          if (error instanceof Refusal || signal.aborted) throw error
          held(sentenceAboutJob(error))
        }
        await wait(pause, undefined, { signal })
      }
    },

    /** The newest Jobs of this kind in the chosen workspace. It has no pages, only a size, and `PAGE` is the most. */
    async recent(kind: MediaKind): Promise<RecentJobs> {
      const [listed, workspaces] = await Promise.allSettled([
        ask(z.array(cliListedJob), 'generate', 'list', '--size', PAGE, ...(ONLY[kind] ? [ONLY[kind]] : [])),
        ask(z.array(cliWorkspace), 'workspace', 'list'),
      ])
      if (listed.status === 'rejected') {
        const { kind: problem } = problemOf(listed.reason)
        return { unknown: sentenceAbout(listed.reason), ...(problem !== 'other' && { problem }) }
      }
      const all = workspaces.status === 'fulfilled' ? workspaces.value : []
      const chosen = all.length > 1 ? all.find((workspace) => workspace.is_selected) : undefined
      return {
        jobs: listed.value.map((job) => recentJob(job, kind)), isAll: listed.value.length < Number(PAGE),
        ...(chosen && { workspace: chosen.name ?? '' }),
      }
    },

    /** Where the 3D model is now that a Job made, by the file that is shown of it. Whoever has the address can open the file. Rejects with a `Refusal` that does not name it. */
    async addressOf(id: string, shown: string): Promise<string> {
      if (!isPlainId(id)) throw new Error('Not the id of a Job')
      return addressOf3d(await ask(cliJob, 'generate', 'get', id).catch((error: unknown) => { throw new Refusal(sentenceAboutJob(error), { cause: error }) }), shown)
    },

    async listModels(): Promise<ModelSummary[]> {
      const models = await ask(z.array(cliModelSummary), 'model', 'list')
      return models.flatMap(({ job_type: id, display_name: name, type }) => (isMedia(type) ? [{ id, name, kind: type }] : []))
    },

    getModel,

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
