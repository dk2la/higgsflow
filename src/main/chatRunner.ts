import { execFile, spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { stripVTControlCharacters } from 'node:util'
import { z } from 'zod'
import type { ChatProgram, SignIn } from '../shared/chat'
import { noteError } from '../shared/errorNotes'
import { messageOf } from '../shared/messageOf'
import { PROGRAM_NAMES } from '../shared/programs'
import type { Programs } from './programs'

/** What is handed to an Agent's program. */
export interface Question {
  text: string
  /** The program's own name for the conversation that goes on, or `null` for a new one. */
  session: string | null
  /** Where it reaches HiggsFlow, and with which secret. */
  access: { address: string; secret: string }
  /** The versions of the program that the user allows, although HiggsFlow does not know them. */
  allowed: ReadonlySet<string>
}

/**
 * The variable a program finds the secret in. The secret is never among the arguments, which every program on the Mac can see, and in
 * no file, which could be left behind.
 */
export const SECRET = 'HIGGSFLOW_SECRET'

/** What an Agent does while it answers. */
export type AgentEvent =
  | { type: 'started'; session: string; notes: string[] }
  | { type: 'text'; text: string }
  | { type: 'action begun'; id: string; name: string; input: unknown }
  /** With what HiggsFlow answered, as far as the program says. */
  | { type: 'action ended'; id: string; failed: boolean; answer: string | null }

interface Failed {
  state: 'failed'; problem: string; until: number | null; unknownVersion?: string
  /** It could do or did something nobody allowed, so it gets no moment to end by itself. */
  forbidden?: true
}
/** How an answer ends. `forgotten` when the program no longer knows the session it should go on with, so that nothing was asked. */
export type Ending = { state: 'done' } | { state: 'stopped' } | { state: 'forgotten' } | Failed

/** One start of an Agent's program, which answers one message. */
export interface Start {
  args: string[]
  /** What it reads from its standard input. */
  input: string
  env: NodeJS.ProcessEnv
  /** What it reads from the file `settings`, if it needs one. The file stays, so nothing secret belongs in it. */
  settings?: string
  /** Told every line the program prints, as far as it is JSON. The ending is the last thing it says. */
  read(line: unknown): (AgentEvent | Ending)[]
  /** What it means that the program did not answer and printed this as an error, if there is more to it than those words. */
  readErrors(errors: string): Ending | undefined
}

/** There is one for each program. Only it knows the program's options and what the program prints. */
export interface AgentProgram {
  id: ChatProgram
  /** With what it prints its version and does nothing else. Only for one that does not say it later, when it answers. */
  saysVersion?: string[]
  signIn: {
    /** With what it says who is signed in, and does nothing else. */
    args: string[]
    /** What that means, and what the variables mean that take the place of it. `printed` is empty if it said nothing. */
    read(printed: string, env: NodeJS.ProcessEnv): SignIn
  }
  /** `settings` is the path of a file it may use, and `version` what it printed as that. An ending if it must not be started. */
  start(question: Question, env: NodeJS.ProcessEnv, settings: string, version: string): Start | Ending
}

/** In milliseconds. */
export interface Limits {
  /** Until the program says its first word. It is no limit for the answer. */
  begin: number
  /** Until it is gone after it has answered. */
  end: number
  /** Until it is gone after it was asked to end. */
  stop: number
}
const LIMITS: Limits = { begin: 60_000, end: 5000, stop: 2000 }

export interface Running {
  /** Settles when the process is gone, never earlier, and never fails. */
  over: Promise<Ending>
  /** Ends the process. */
  stop(): Promise<Ending>
}

/**
 * Hands one message to an Agent's program, unmodified and in an empty folder, and tells what it does. Nothing it prints can
 * make this fail: a line nobody knows is passed over, because every version of these programs adds some.
 */
export function ask(
  { id, saysVersion, start }: AgentProgram, programs: Pick<Programs, 'toStart'>, folder: string, question: Question,
  hear: (event: AgentEvent) => void, { begin, end, stop }: Limits = LIMITS,
): Running {
  const name = PROGRAM_NAMES[id]
  let child: ChildProcess | undefined
  let stopped = false
  let found = false
  let notStarted!: (ending: Ending) => void
  const early = new Promise<Ending>((resolve) => { notStarted = resolve })
  // Finding the program can take seconds. Whoever stops it by then does not wait for that.
  const over = Promise.race([run(), early])
    .catch((error: unknown): Ending => {
      // That it is not on this Mac is for the user to solve.
      if (found) noteError('An Agent could not be asked', error, { program: id })
      return failed(messageOf(error))
    })
    .then((ending): Ending => (stopped ? { state: 'stopped' } : ending))

  async function run(): Promise<Ending> {
    const { file: program, env } = await programs.toStart(id)
    found = true
    await mkdir(folder, { recursive: true })
    if (stopped) return { state: 'stopped' }
    const version = saysVersion ? await versionOf(program, saysVersion, env) : ''
    if (stopped) return { state: 'stopped' }
    if (typeof version !== 'string') return version
    // Beside the folder, which stays empty.
    const file = `${folder}.json`
    const started = start(question, env, file, version)
    if ('state' in started) return started
    const { args, input, env: own, settings, read, readErrors } = started
    if (settings !== undefined) await writeWhole(file, settings)
    if (stopped) return { state: 'stopped' }

    let ending: Ending | undefined
    let silent = true
    const giveUp = setTimeout(kill, begin)
    const take = (line: string) => {
      const said = parsed(line)
      if (said === undefined || ending) return
      if (silent) clearTimeout(giveUp)
      silent = false
      for (const event of read(said)) {
        if ('type' in event) {
          if (!stopped) hear(event)
        } else {
          ending = event
          if (event.state === 'done') setTimeout(kill, end).unref()
          else endGroup(child!, 'forbidden' in event ? 0 : stop)
        }
      }
    }
    let rest = ''
    let errors = ''
    const problem = await launch(program, args, own, input, (text) => {
      const lines = (rest + text).split('\n')
      rest = lines.pop()!
      lines.forEach(take)
    }, (text) => { errors = (errors + text).slice(-2000) })
    clearTimeout(giveUp)
    if (problem) return couldNotStart(problem)
    take(rest)
    if (ending?.state !== 'done') ending = readErrors(errors) ?? ending
    return ending ?? noAnswer(errors, silent)
  }

  /** Starts the program, and is done when it is gone. Gives why it could not be started, if that is so. */
  async function launch(
    program: string, args: string[], env: NodeJS.ProcessEnv, input: string, print: (text: string) => void, printError: (text: string) => void,
  ): Promise<unknown> {
    // In a group of its own it can be ended with everything it started.
    let running: ChildProcessWithoutNullStreams
    try {
      running = child = spawn(program, args, { cwd: folder, env, detached: true })
    } catch (problem) {
      // Most reasons come as an event, further down.
      return problem
    }
    running.stdout.setEncoding('utf8').on('data', print)
    running.stderr.setEncoding('utf8').on('data', printError)
    // It may be gone before it has read anything.
    running.stdin.on('error', () => {}).end(input)
    return new Promise((resolve) => {
      running.on('error', resolve)
      // What it leaves running would keep the output open.
      running.on('exit', () => signal(running, 'SIGKILL'))
      running.on('close', () => resolve(null))
    })
  }

  const kill = () => { if (child) endGroup(child, 0) }

  /** What the program prints as its version, or how the answer ends because it does not. */
  async function versionOf(program: string, args: string[], env: NodeJS.ProcessEnv): Promise<string | Ending> {
    let [version, errors] = ['', '']
    const giveUp = setTimeout(kill, begin)
    const problem = await launch(program, args, env, '', (text) => { version += text }, (text) => { errors += text })
    clearTimeout(giveUp)
    if (problem) return couldNotStart(problem)
    return version || noAnswer(errors, true)
  }

  function noAnswer(errors: string, silent: boolean): Ending {
    // What it printed is not noted, not even its errors: they can repeat the message.
    if (!stopped) noteError("An Agent's program ended without an answer", null, { program: id, silent, exit: child?.exitCode, signal: child?.signalCode })
    if (silent && !errors) return failed(`${name} did not answer. Send your message again.`)
    return failed(`${name} stopped before it had answered.${quoted(errors)} Send your message again. If that does not help, update ${name}.`)
  }

  function couldNotStart(problem: unknown): Ending {
    noteError("An Agent's program could not be started", problem, { program: id })
    return failed(`${name} could not be started. Install it again, or choose another one under "Installed programs" in the command menu (⌘K).`)
  }

  return {
    over,
    stop() {
      stopped = true
      if (child) endGroup(child, stop)
      else notStarted({ state: 'stopped' })
      return over
    },
  }
}

/** With which sign-in the program answers now. Asks nobody anything that costs. */
export async function signInOf({ id, signIn: { args, read } }: AgentProgram, programs: Pick<Programs, 'toStart'>, folder: string): Promise<SignIn> {
  try {
    const { file, env } = await programs.toStart(id)
    await mkdir(folder, { recursive: true })
    const printed = await new Promise<string>((resolve) => {
      // It ends with an error when nobody is signed in.
      const child = execFile(file, args, { cwd: folder, env, timeout: SIGN_IN_MS, killSignal: 'SIGKILL' }, (_, printed, errors) => resolve(printed + errors))
      child.stdin?.on('error', () => {}).end()
    })
    return read(printed, env)
  } catch {
    // It is not there or cannot be started, which the user learns where they need it.
    return { paidBy: 'unknown' }
  }
}
const SIGN_IN_MS = 10_000

/** Another start may read the file at the same moment. */
async function writeWhole(path: string, content: string): Promise<void> {
  const part = `${path}.${crypto.randomUUID()}`
  await writeFile(part, content, { mode: 0o600 })
  await rename(part, path)
}

export const failed = (problem: string, until: number | null = null): Failed => ({ state: 'failed', problem, until })
export const forbidden = (why: string): Failed => ({ ...failed(`${why}, so it was stopped. Look for a new version of HiggsFlow.`), forbidden: true })
/** The program used a tool of its own. What that is called is text from outside. */
export function usedItsOwn(program: ChatProgram, tool: string): Failed {
  noteError('An Agent used a tool of its own', null, { program })
  const name = PROGRAM_NAMES[program]
  return forbidden(`${name} used something of its own (${/^[\w.:/ -]{1,80}$/.test(tool) ? tool : 'unknown'}), which HiggsFlow does not allow`)
}

const textPart = z.object({ type: z.literal('text'), text: z.string() })
/** What HiggsFlow answered to a program, in the parts that every one of them hands on as they are. */
export const firstText = (parts: unknown[]): string | null => {
  for (const part of parts) {
    const read = textPart.safeParse(part)
    if (read.success) return read.data.text
  }
  return null
}

/**
 * What a program said, for a sentence to the user. It can be anything, so only the first line is repeated, without colours and
 * signs that cannot be seen, and without what could be a key, because people show others what is on their screen.
 */
export function quoted(words: string): string {
  const readable = (line: string) => line.replace(/[\p{C}\s]+/gu, ' ').trim().replace(/[\w-]{32,}/g, '…')
  const line = stripVTControlCharacters(words).split('\n').map(readable).find(Boolean)
  if (!line) return ''
  return ` It said: “${line.length > MOST_QUOTED ? `${line.slice(0, MOST_QUOTED)}…` : line}”.`
}
const MOST_QUOTED = 200

export function parsed(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

/** Asks the program to end, and does not wait longer than this. */
function endGroup(child: ChildProcess, patience: number): void {
  // The Mac may have given its number to another program by then.
  const isGone = child.exitCode !== null || child.signalCode !== null
  if (isGone) return
  signal(child, patience ? 'SIGTERM' : 'SIGKILL')
  if (patience) setTimeout(() => endGroup(child, 0), patience)
}

function signal(child: ChildProcess, name: NodeJS.Signals): void {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, name)
  } catch {
    // It is gone already.
  }
}
