import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface Answer {
  /** Printed on standard output the way the CLI prints JSON. */
  json?: unknown
  /** Standard output that is not JSON. */
  stdout?: string
  stderr?: string
  /** 0 unless given. */
  exit?: number
  /** Half of the output comes, then the program is gone. */
  cutOff?: true
  /** No answer comes. */
  hangs?: true
  /** It comes when the test tells another one. */
  waits?: true
  /** What other commands answer from then on, as if `answer` had been called for each: after `auth login`, `workspace list` works. */
  afterwards?: Record<string, Answer | null>
}

/**
 * Puts a stand-in for Higgsfield's CLI into this folder. It is started like the real one, plays the recorded answers in
 * `answers/` and counts what it was asked. CONTRIBUTING.md says how to add an answer.
 */
export async function standIn(folder: string) {
  const file = join(folder, 'higgsfield')
  await mkdir(join(folder, 'answers'), { recursive: true })
  const install = () => symlink(join(import.meta.dirname, 'higgsfield'), file)
  await install()
  return {
    /** For `HIGGSFLOW_PROGRAMS`, when the whole app is started. */
    folder,
    toStart: async () => ({ file, env: process.env }),
    install,
    remove: () => rm(file),
    /**
     * What it says from now on to every call that begins with these words, such as `model get` or `model get z_image`. The
     * one with the most words wins. With `null`, what was recorded again.
     */
    async answer(command: string, answer: Answer | null): Promise<void> {
      const path = join(folder, 'answers', `${command.replaceAll(' ', '-')}.json`)
      if (!answer) return rm(path, { force: true })
      // Never read half written.
      await writeFile(`${path}.new`, JSON.stringify(answer))
      await rename(`${path}.new`, path)
    },
    /** How many calls that begin with these words have not come to an end. */
    running: (command: string): Promise<number> => new Promise((resolve) => {
      execFile('pgrep', ['-f', `${file} ${command}`], (_error, pids) => resolve(pids.split('\n').filter(Boolean).length))
    }),
    /** The arguments of every call so far, oldest first. With a command, such as `generate create`, only of those. */
    async calls(command = ''): Promise<string[][]> {
      const lines = await readFile(join(folder, 'calls.jsonl'), 'utf8').catch(() => '')
      const calls = lines.split('\n').filter(Boolean).map((line) => JSON.parse(line) as string[])
      return calls.filter((args) => args.join(' ').startsWith(command))
    },
  }
}
