import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** A line of the real program. */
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

/** What the real Claude Code printed, with everything about the account and the Mac replaced: `answer`, `action`, `signed-out`. */
export const recorded = (name: string): Line[] =>
  readFileSync(join(import.meta.dirname, 'claude-streams', `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Line)

/** A piece of text as it is written, which the real one sends in the same form. */
export const writes = (text: string): Line => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })

/** A recording taken apart, for a test that wants something to happen in between: the first line, and what stands at the end. */
export const [BEGINS, ENDS] = [recorded('answer')[0]!, recorded('answer').at(-1)!]

/** Puts a stand-in for Claude Code into this folder. It is started like the real one and answers with a recording until told otherwise. */
export async function claudeStandIn(folder: string) {
  await mkdir(folder, { recursive: true })
  const file = join(folder, 'claude')
  // It may be there already, from before a restart of the app.
  if (!existsSync(file)) await symlink(join(import.meta.dirname, 'claude'), file)
  return {
    file,
    /** What it does from now on, each time it is started. */
    async plays(...steps: Step[]): Promise<void> {
      const path = join(folder, 'claude-steps.json')
      // Never read half written.
      await writeFile(`${path}.new`, JSON.stringify(steps))
      await rename(`${path}.new`, path)
    },
    /** It no longer knows this session from now on, as after some weeks. What it is asked to go on with there fails. */
    forgets: (session: string, saysSo: 'with the result' | 'as an error') =>
      writeFile(join(folder, 'claude-forgotten.json'), JSON.stringify({ session, saysSo })),
    /** Lets every start go on that waits for this. */
    goOn: (name: string) => writeFile(join(folder, `claude-may-${name}`), ''),
    /** How it was started so far, oldest first. `message` is what the user wrote, and `data` what the app says before that. */
    async starts() {
      const lines = await readFile(join(folder, 'claude-starts.jsonl'), 'utf8').catch(() => '')
      return lines.split('\n').filter(Boolean).map((line) => {
        const start = JSON.parse(line) as {
          args: string[]; message: string; servers: Record<string, unknown>; secret: string; pid: number; folder: string; files: string[]; variables: string[]
        }
        const [, data, message] = /^<higgsflow>(.*)<\/higgsflow>\n\n([^]*)$/.exec(start.message)!
        return { ...start, message: message!, data: JSON.parse(data!) as { project: object; selectedNodes: object[] }, line: data! }
      })
    },
  }
}
