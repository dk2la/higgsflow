import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { openUpdates } from '../../src/main/updates'
import { emptyFolder } from '../core/helper'

it('offers the files of a release that is not published yet to an app on this computer', async () => {
  const files = await emptyFolder()
  const name = 'HiggsFlow-1.3.0-apple-silicon.zip'
  const about = {
    version: '1.3.0', name: 'HiggsFlow 1.3.0', url: `https://github.com/dk2la/higgsflow/releases/download/v1.3.0/${name}`,
    sha256: createHash('sha256').update('the new version').digest('hex'), size: 15,
  }
  await writeFile(join(files, name), 'the new version')
  await writeFile(join(files, 'update.json'), JSON.stringify({ currentRelease: '1.3.0', releases: [{ version: '1.3.0', updateTo: about }] }))
  await writeFile(join(files, 'notes.md'), 'Draws faster.')
  const offer = spawn(process.execPath, ['build/offer.mjs', files], { stdio: ['ignore', 'pipe', 'inherit'] })
  onTestFinished(() => { offer.kill() })
  let said = ''
  offer.stdout.on('data', (part) => { said += part })
  await expect.poll(() => said, { timeout: 15_000 }).toMatch(/^HiggsFlow 1\.3\.0 is offered .*HIGGSFLOW_UPDATES=http:\/\/127\.0\.0\.1:\d+\/latest\n/)

  let got: string | undefined
  const updates = openUpdates({
    macOS: '13.0',
    version: '1.2.0', address: /http:\S+/.exec(said)![0], fetch, folder: await emptyFolder(), idle: async () => {},
    installer: { check: async () => {}, prepare: async ({ path }) => { got = await readFile(path, 'utf8') }, restart: async () => {} },
  })
  onTestFinished(() => updates.close())
  await updates.look()
  expect(updates.state()).toMatchObject({ release: { version: '1.3.0', news: 'Draws faster.' }, problem: null })
  await updates.install()
  expect(updates.state()).toMatchObject({ step: 'ready', problem: null })
  expect(got).toBe('the new version')
}, 30_000)
