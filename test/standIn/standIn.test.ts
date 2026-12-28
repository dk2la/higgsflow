import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { emptyFolder } from '../core/helper'
import { standIn } from '.'

/** Starts it like the real CLI. */
async function started() {
  const cli = await standIn(await emptyFolder())
  const { file, env } = await cli.toStart()
  const run = (...args: string[]) => new Promise<{ exit: unknown; stdout: string; stderr: string }>((resolve) => {
    execFile(file, args, { env }, (error, stdout, stderr) => resolve({ exit: error ? error.code : 0, stdout, stderr })).stdin!.end()
  })
  return { cli, run }
}

it('says its version, which a test can change', async () => {
  const { cli, run } = await started()
  expect(await run('--version')).toMatchObject({ exit: 0, stdout: expect.stringMatching(/^higgsfield 1\.2\.5 /) })
  await cli.answer('version', { stdout: 'higgsfield 9.0.0 (0000000) built 2030-01-01T00:00:00Z\n' })
  expect((await run('--version')).stdout).toMatch(/^higgsfield 9\.0\.0 /)
})

it('plays the answer for the longest beginning, what the test told before what was recorded', async () => {
  const { cli, run } = await started()
  const kling = await run('model', 'get', 'kling3_0', '--json')
  expect(JSON.parse(kling.stdout)).toMatchObject({ job_type: 'kling3_0' })
  await cli.answer('model get', { json: 'any' })
  await cli.answer('model get z_image', { json: 'this' })
  expect(await run('model', 'get', 'kling3_0', '--json')).toMatchObject({ stdout: '"any"\n' })
  expect(await run('model', 'get', 'z_image', '--json')).toMatchObject({ stdout: '"this"\n' })
  await cli.answer('model get', null)
  expect(await run('model', 'get', 'kling3_0', '--json')).toEqual(kling)
})

it('answers other commands differently once one was called, if the test said so', async () => {
  const { cli, run } = await started()
  await cli.answer('workspace list', { exit: 2, stderr: 'Error: signed out\n' })
  await cli.answer('auth login', { stdout: 'Successfully authenticated.\n', afterwards: { 'workspace list': null, 'model get': { json: 'this' } } })
  expect(await run('workspace', 'list', '--json')).toMatchObject({ exit: 2 })
  expect(await run('auth', 'login')).toEqual({ exit: 0, stdout: 'Successfully authenticated.\n', stderr: '' })
  expect(await run('workspace', 'list', '--json')).toMatchObject({ exit: 0, stdout: expect.stringContaining('Studio Fox') })
  expect(await run('model', 'get', 'z_image', '--json')).toMatchObject({ stdout: '"this"\n' })
})

it('waits with its answer until the test tells one', async () => {
  const { cli, run } = await started()
  await cli.answer('generate cost', { waits: true })
  let ended = false
  const asked = run('generate', 'cost', 'z_image', '--json').finally(() => { ended = true })
  await expect.poll(() => cli.calls('generate cost')).toHaveLength(1)
  expect(ended).toBe(false)
  await cli.answer('generate cost', { json: { credits: 3 } })
  expect(JSON.parse((await asked).stdout)).toEqual({ credits: 3 })
})

it('says so when nobody recorded an answer, and counts the call', async () => {
  const { cli, run } = await started()
  expect(await run('upload', 'create', 'fox.png')).toMatchObject({
    exit: 70, stdout: '', stderr: expect.stringContaining('The stand-in has no answer for: higgsfield upload create fox.png'),
  })
  await run('model', 'list')
  expect(await cli.calls('upload create')).toEqual([['upload', 'create', 'fox.png']])
  expect(await cli.calls()).toHaveLength(2)
})

it('takes a value that begins with @ for a file, like the real one', async () => {
  const { cli, run } = await started()
  await cli.answer('generate cost', { json: { credits: 0.15 } })
  const cost = (...prompt: string[]) => run('generate', 'cost', 'z_image', ...prompt, '--json')
  for (const prompt of [['--prompt', '@anna walks'], ['--prompt=@anna walks']]) {
    expect(await cost(...prompt)).toEqual({ exit: 4, stdout: '', stderr: 'Error: Failed to read anna walks.\n' })
  }
  expect(await cost('--prompt', ' @anna walks')).toMatchObject({ exit: 0 })
})

it('takes a Job, and has its picture at once, under another id each time', async () => {
  const { run } = await started()
  const create = async () => (JSON.parse((await run('generate', 'create', 'z_image', '--prompt', 'a fox', '--json')).stdout) as [string])[0]
  const [first, second] = [await create(), await create()]
  expect(second).not.toBe(first)
  expect(JSON.parse((await run('generate', 'get', first, '--json')).stdout)).toMatchObject({ id: first, status: 'completed', result_url: 'https://example.com/fox.png' })
})

it('holds nothing about an account', async () => {
  // Made-up ones: 00000000-0000-4000-8000-000000000001, anna@example.com, https://example.com/fox.png, /Users/anna.
  const suspicious = /\/Users\/(?!anna\b)\w+|(?!00000000-0000-4000-8000-)\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|[\w.+-]+@(?!example\.com\b)[\w-]+\.\w+|https?:\/\/(?!example\.com\/)[^\s"]*/gi
  const recorded = await Promise.all(['answers', 'claude-streams', 'codex-streams'].map(async (folder) =>
    (await readdir(join(import.meta.dirname, folder))).map((name) => join(folder, name))))
  for (const file of [...recorded.flat(), 'failures.ts']) {
    expect((await readFile(join(import.meta.dirname, file), 'utf8')).match(suspicious), file).toBeNull()
  }
})
