import { execFile } from 'node:child_process'
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { beforeEach, expect, it, onTestFinished } from 'vitest'

const run = promisify(execFile)
let folder: string
let commit: string

// Stands in for GitHub's own program. `answers.json` says what it prints, and for what it fails.
const GH = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const args = process.argv.slice(2)
const notes = args.indexOf('--notes-file')
appendFileSync(join(__dirname, 'calls.jsonl'), JSON.stringify(notes < 0 ? args : args.with(notes + 1, readFileSync(args[notes + 1], 'utf8'))) + '\\n')
const { stdout = '', stderr = '', exit = 0 } = JSON.parse(readFileSync(join(__dirname, 'answers.json'), 'utf8'))[args.slice(0, 2).join(' ')] ?? {}
process.stdout.write(stdout)
process.stderr.write(stderr)
process.exitCode = exit
`

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'higgsflow-draft-'))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  for (const name of ['files', 'gh']) await mkdir(join(folder, name))
  for (const name of ['HiggsFlow-1.2.0-apple-silicon.dmg', 'HiggsFlow-1.2.0-apple-silicon.zip', 'update.json']) await appendFile(join(folder, 'files', name), '')
  await writeFile(join(folder, 'gh/gh'), GH)
  await chmod(join(folder, 'gh/gh'), 0o755)
  commit = (await run('git', ['rev-parse', 'HEAD'])).stdout.trim()
})

/** Makes the draft with these answers of GitHub, and gives what GitHub was asked to do. */
async function draft(answers: Record<string, { stdout?: string; stderr?: string; exit?: number }>) {
  await writeFile(join(folder, 'gh/answers.json'), JSON.stringify(answers))
  const outcome = await run(process.execPath, [resolve('build/draft.mjs'), 'v1.2.0', join(folder, 'files')], {
    env: { ...process.env, PATH: join(folder, 'gh') + delimiter + process.env.PATH },
  }).then(() => ({ code: 0, said: '' }), ({ code, stderr }) => ({ code, said: stderr as string }))
  const calls = (await readFile(join(folder, 'gh/calls.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as string[])
  return { ...outcome, calls: calls.filter(([, what]) => ['create', 'upload', 'edit', 'delete'].includes(what!)) }
}
const files = () => ['HiggsFlow-1.2.0-apple-silicon.dmg', 'HiggsFlow-1.2.0-apple-silicon.zip', 'update.json'].map((name) => join(folder, 'files', name))
const NONE = { stderr: 'release not found\n', exit: 1 }

it('makes a draft that says for which Macs it is, with what the release pull request says', async () => {
  const pulls = [
    { base: { ref: 'develop' }, merge_commit_sha: commit, body: 'Another one' },
    { base: { ref: 'master' }, merge_commit_sha: commit, body: 'Sounds have a **player** now, for `$5`.' },
    { base: { ref: 'master' }, merge_commit_sha: '0'.repeat(40), body: 'An older release' },
  ]
  const { code, calls } = await draft({ 'release view': NONE, [`api repos/{owner}/{repo}/commits/${commit}/pulls`]: { stdout: JSON.stringify(pulls) } })
  expect(code).toBe(0)
  expect(calls).toEqual([[
    'release', 'create', 'v1.2.0', '--draft', '--verify-tag', '--title', 'v1.2.0', '--notes-file', expect.any(String), ...files(),
  ]])
  const notes = calls[0]![8]!
  expect(notes).toMatch(/^\*\*For Macs with Apple silicon \(M1 or newer\) and macOS 13 or newer\.\*\* Intel Macs are not supported\.\n/)
  expect(notes).toContain('HiggsFlow-1.2.0-apple-silicon.dmg')
  // From this heading on, the app shows it to those who have an earlier version.
  expect(notes).toMatch(/\n## What is new\n\nSounds have a \*\*player\*\* now, for `\$5`\.\n$/)
  expect(notes).not.toMatch(/Another one|An older release/)
})

it('gives a draft that is there already the new files, and keeps what somebody wrote in it', async () => {
  const { code, calls } = await draft({ 'release view': { stdout: '{"isDraft":true}' } })
  expect(code).toBe(0)
  expect(calls).toEqual([['release', 'upload', 'v1.2.0', '--clobber', ...files()]])
})

it('leaves a published release alone, and does not take a failure of GitHub for a missing release', async () => {
  const published = await draft({ 'release view': { stdout: '{"isDraft":false}' } })
  expect(published).toMatchObject({ code: 1, calls: [], said: expect.stringContaining('v1.2.0 is published already') })
  const failed = await draft({ 'release view': { stderr: 'HTTP 503\n', exit: 1 } })
  expect(failed).toMatchObject({ code: 1, calls: [], said: expect.stringContaining('HTTP 503') })
})
