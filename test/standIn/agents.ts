import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** A line of a real program. */
export interface Line { type: string; [name: string]: unknown }

export type Step =
  | Line
  /** Printed as it is: half a line, or words between the lines. */
  | { print: string }
  /** Printed as an error. */
  | { error: string }
  /**
   * Connects to HiggsFlow with what the program was started with, and really uses this tool. "$approval.id" in the input stands for
   * what the last tool answered there.
   */
  | { uses: string; input: Record<string, unknown> }
  /** Goes on when the test says so, with `goOn`. */
  | { waitFor: string }
  | { exit: number }
  /** Goes on for ever, and does not end when it is asked to. */
  | { hangs: true }

/** What a program can do in a test, each in its own lines, so that one test can be about all of them. */
export interface AgentStandIn {
  id: 'claude' | 'codex'
  /** As the user knows it. */
  name: string
  /** The session of the recorded answer. */
  session: string
  /** Its first words, in this session or in that one. */
  begins(session?: string): Line
  /** Writes a text, apart from the last one. */
  says(text: string): Line[]
  /** Begins something with a tool of HiggsFlow, without really doing it. */
  begun(id: string, tool: string, input: object): Line
  /** Is told that it did not work. */
  refused(id: string, words: string): Line
  ends: Line
  /** A whole answer. */
  answer: Line[]
  /** Ends without an answer, for a reason its company gives in these words. */
  fails(words: string): Step[]
  notSignedIn: { steps: Step[]; problem: string }
  /** The limit of the plan is reached. `until` is when that ends, in whole minutes. */
  limit(until: Date): { steps: Step[]; problem: string }
  /** What it may print besides, which means nothing here. */
  unknown: Step[]
  /** How it can say that it no longer knows a session. */
  forgets: ('with the result' | 'as an error')[]
  /** Puts it into this folder. */
  in(folder: string): Promise<StandIn>
}
export type StandIn = Awaited<ReturnType<typeof putInto>>

export const recordedBy = (id: AgentStandIn['id'], name: string): Line[] =>
  readFileSync(join(import.meta.dirname, `${id}-streams`, `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Line)

/** Puts the stand-in for a program into this folder. It is started like the real one and gives the recorded answer until told otherwise. */
export async function putInto(folder: string, id: AgentStandIn['id']) {
  await mkdir(folder, { recursive: true })
  const file = join(folder, id)
  // It may be there already, from before a restart of the app.
  if (!existsSync(file)) await symlink(join(import.meta.dirname, id), file)
  /** Never read half written. */
  async function tell(what: string, value: unknown): Promise<void> {
    const path = join(folder, `${id}-${what}.json`)
    await writeFile(`${path}.new`, JSON.stringify(value))
    await rename(`${path}.new`, path)
  }
  return {
    file,
    /** What it does from now on, each time it is started. */
    plays: (...steps: Step[]) => tell('steps', steps),
    /** It no longer knows this session from now on, as after some weeks. What it is asked to go on with there fails. */
    forgets: (session: string, saysSo: 'with the result' | 'as an error') => tell('forgotten', { session, saysSo }),
    /** What it prints from now on when it is asked for its version. Only Codex is. */
    isVersion: (printed: string) => tell('version', printed),
    /** How it answers from now on when it is asked who is signed in: text, or for Claude Code also what it prints as JSON. */
    isSignedIn: (status: string | object) => tell('signIn', status),
    /** Lets every start go on that waits for this. */
    goOn: (name: string) => writeFile(join(folder, `${id}-may-${name}`), ''),
    /** How it was started so far, oldest first. `message` is what the user wrote, and `data` what the app says before that. */
    async starts() {
      const lines = await readFile(join(folder, `${id}-starts.jsonl`), 'utf8').catch(() => '')
      return lines.split('\n').filter(Boolean).map((line) => {
        const start = JSON.parse(line) as {
          args: string[]; message: string; secret: string; pid: number; folder: string; files: string[]; variables: string[]
          /** The session it was asked to go on with. */
          resumed: string | null
          /** Those Claude Code was given. */
          servers: Record<string, unknown>
          /** Those Codex was given. */
          settings: Record<string, unknown>
          /** On which computer Codex was told to work. */
          computer: string
        }
        const [, data, message] = /^<higgsflow>(.*)<\/higgsflow>\n\n([^]*)$/.exec(start.message)!
        return { ...start, message: message!, data: JSON.parse(data!) as { project: object; selectedNodes: { id: string }[]; moreSelectedNodes?: string[] }, line: data! }
      })
    },
  }
}
