import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { MediaKind, Model } from '../../src/shared/types'

export interface Answer {
  /** Printed on standard output the way the CLI prints JSON. `<new id>` in it becomes a new id each time, and `<id>` the one asked about. */
  json?: unknown
  /** Standard output that is not JSON. */
  stdout?: string
  stderr?: string
  /** 0 unless given. */
  exit?: number
  /** Half of the output comes, then the program is gone. */
  cutOff?: true
  /** The answer comes so many milliseconds after the call was counted. */
  after?: number
  /** No answer comes. */
  hangs?: true
  /** It comes when the test tells another one. */
  waits?: true
  /** For a list that comes in pages: what it says to each `--cursor`, and with `''` to a call without one. */
  pages?: Record<string, Answer>
  /** What other commands answer from then on, as if `answer` had been called for each: after `auth login`, `workspace list` works. */
  afterwards?: Record<string, Answer | null>
}

/** What `generate get` says about any Job. A finished one has the picture `fox.png`, unless another address is given. */
export const jobIs = (status: string, address = status === 'completed' ? 'https://example.com/fox.png' : null): Answer => ({
  json: { id: '<id>', job_type: 'z_image', display_name: 'Z Image', status, params: {}, result_url: address, min_result_url: null },
})

/** A Job as `generate list` has it, finished and made with nothing but a text, unless the test says otherwise. */
export const listedJob = (more: Record<string, unknown> = {}) => ({
  id: '<new id>', job_type: 'z_image', display_name: 'Z Image', status: 'completed', created_at: '2026-12-28T09:30:00.123456Z',
  params: { prompt: 'a red fox' }, result_url: 'https://example.com/fox.png', min_result_url: null, ...more,
})

/** A Model as Higgsfield described it when it was recorded, for tests that need no CLI. */
export function recordedModel(id: string): Model {
  const { json } = JSON.parse(readFileSync(join(import.meta.dirname, 'answers', `model-get-${id}.json`), 'utf8')) as {
    json: Pick<Model, 'params' | 'rules'> & { display_name: string; type: MediaKind }
  }
  return { id, name: json.display_name, kind: json.type, params: json.params, rules: json.rules }
}

/** All that were recorded. */
export const recordedModels = (): Model[] => readdirSync(join(import.meta.dirname, 'answers'))
  .flatMap((file) => /^model-get-(.+)\.json$/.exec(file)?.[1] ?? []).map(recordedModel)

/**
 * Puts a stand-in for Higgsfield's CLI into this folder. It is started like the real one, plays the recorded answers in
 * `answers/` and counts what it was asked. CONTRIBUTING.md says how to add an answer.
 */
export async function standIn(folder: string) {
  const file = join(folder, 'higgsfield')
  for (const name of ['answers', 'files']) await mkdir(join(folder, name), { recursive: true })
  await copyFile(join(import.meta.dirname, '..', 'media', 'fox.png'), join(folder, 'files', 'fox.png'))
  const install = () => symlink(join(import.meta.dirname, 'higgsfield'), file)
  await install()
  return {
    /** For `HIGGSFLOW_PROGRAMS`, when the whole app is started. */
    folder,
    /** What the app finds at `https://example.com/`. Without a test saying otherwise, the picture of every Job is `fox.png`. */
    files: join(folder, 'files'),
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
