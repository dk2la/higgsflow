import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { stripVTControlCharacters } from 'node:util'
import { noteError } from '../shared/errorNotes'
import { PROGRAM_NAMES, type ProgramId } from '../shared/programs'
import type { Programs } from './programs'

/** What is handed to an Agent's program. */
export interface Question {
  text: string
  /** The program's own name for the conversation that goes on, or `null` for a new one. */
  session: string | null
  /** Where it reaches HiggsFlow, and with which secret. */
  access: { address: string; secret: string }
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

/** How an answer ends. `forgotten` when the program no longer knows the session it should go on with, so that nothing was asked. */
export type Ending = { state: 'done' } | { state: 'stopped' } | { state: 'forgotten' } | { state: 'failed'; problem: string; until: number | null }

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
  id: ProgramId
  /** `settings` is the path of a file it may use. */
  start(question: Question, env: NodeJS.ProcessEnv, settings: string): Start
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
  { id, start }: AgentProgram, programs: Pick<Programs, 'toStart'>, folder: string, question: Question,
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
      return failed(error instanceof Error ? error.message : String(error))
    })
    .then((ending): Ending => (stopped ? { state: 'stopped' } : ending))

  async function run(): Promise<Ending> {
    const { file: program, env } = await programs.toStart(id)
    found = true
    await mkdir(folder, { recursive: true })
    if (stopped) return { state: 'stopped' }
    // Beside the folder, which stays empty.
    const file = `${folder}.json`
    const { args, input, env: own, settings, read, readErrors } = start(question, env, file)
    if (settings !== undefined) await writeWhole(file, settings)
    if (stopped) return { state: 'stopped' }
    // In a group of its own it can be ended with everything it started.
    let running: ChildProcessWithoutNullStreams
    try {
      running = child = spawn(program, args, { cwd: folder, env: own, detached: true })
    } catch (problem) {
      // Most reasons come as an event, further down.
      return couldNotStart(problem)
    }
    let ending: Ending | undefined
    let silent = true
    const giveUp = setTimeout(() => endGroup(running, 0), begin)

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
          if (event.state === 'done') setTimeout(() => endGroup(running, 0), end).unref()
          else endGroup(running, stop)
        }
      }
    }
    let rest = ''
    let errors = ''
    running.stdout.setEncoding('utf8').on('data', (text: string) => {
      const lines = (rest + text).split('\n')
      rest = lines.pop()!
      lines.forEach(take)
    })
    running.stderr.setEncoding('utf8').on('data', (text: string) => { errors = (errors + text).slice(-2000) })
    // It may be gone before it has read anything.
    running.stdin.on('error', () => {}).end(input)

    const problem = await new Promise<Error | null>((resolve) => {
      running.on('error', resolve)
      // What it leaves running would keep the output open.
      running.on('exit', () => signal(running, 'SIGKILL'))
      running.on('close', () => resolve(null))
    })
    clearTimeout(giveUp)
    if (problem) return couldNotStart(problem)
    take(rest)
    if (ending?.state !== 'done') ending = readErrors(errors) ?? ending
    if (ending) return ending
    // What it printed is not noted, not even its errors: they can repeat the message.
    if (!stopped) noteError("An Agent's program ended without an answer", null, { program: id, silent, exit: running.exitCode, signal: running.signalCode })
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

/** Another start may read the file at the same moment. */
async function writeWhole(path: string, content: string): Promise<void> {
  const part = `${path}.${crypto.randomUUID()}`
  await writeFile(part, content, { mode: 0o600 })
  await rename(part, path)
}

export const failed = (problem: string, until: number | null = null): Extract<Ending, { state: 'failed' }> => ({ state: 'failed', problem, until })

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

function parsed(line: string): unknown {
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
