import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, expect, it } from 'vitest'

const run = promisify(execFile)
let folder: string
const git = (...args: string[]) => run('git', [
  '-c', 'user.name=Anna', '-c', 'user.email=anna@example.com', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=master', ...args,
], { cwd: folder })

/** What the check says of this tag for the commit that is checked out. */
const check = (tag: string) => run(process.execPath, [resolve('build/releaseTag.mjs'), tag], { cwd: folder })
  .then(({ stdout }) => ({ code: 0, said: stdout }), ({ code, stderr }) => ({ code, said: stderr as string }))

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'higgsflow-tag-'))
  await git('init', '--quiet')
  await writeFile(join(folder, 'package.json'), '{ "version": "1.2.0" }')
  await git('add', '.')
  await git('commit', '--quiet', '--message', 'Release v1.2.0')
  // As a clone has it.
  await git('update-ref', 'refs/remotes/origin/master', 'HEAD')
})
afterAll(() => rm(folder, { recursive: true, force: true }))

it('lets a release begin only with the tag of its version, on master', async () => {
  expect(await check('v1.2.0')).toEqual({ code: 0, said: 'v1.2.0 fits the version in package.json and is on master.\n' })
  for (const other of ['v1.2.1', '1.2.0', 'v1.2.0-trial.1', '']) {
    expect(await check(other)).toEqual({ code: 1, said: `The tag is "${other}", but package.json has version 1.2.0, whose tag is "v1.2.0".\n` })
  }
  // master went on since, which changes nothing.
  await git('commit', '--quiet', '--allow-empty', '--message', 'Release v1.3.0')
  await git('update-ref', 'refs/remotes/origin/master', 'HEAD')
  await git('checkout', '--quiet', 'HEAD~1')
  expect((await check('v1.2.0')).code).toBe(0)
  await git('commit', '--quiet', '--allow-empty', '--message', 'Something that was never merged')
  expect(await check('v1.2.0')).toEqual({ code: 1, said: 'v1.2.0 is not on master. Only what was merged into master is released.\n' })
})
