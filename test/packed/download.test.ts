import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, readlink, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, onTestFinished } from 'vitest'
import { packedApp } from '../app/open'
import { copyWithOwnId } from './finder'

const run = promisify(execFile)
const { version } = JSON.parse(await readFile('package.json', 'utf8')) as { version: string }
const NAME = `HiggsFlow-${version}-apple-silicon`

const newFolder = async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'higgsflow-download-')))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  return folder
}
/** What the check says of the files in this folder. */
const check = (files: string) => run(process.execPath, ['build/check.mjs', files])
  .then(({ stdout }) => ({ code: 0, said: stdout }), ({ code, stdout }) => ({ code, said: stdout as string }))

it('is a disk image for people and an archive for updates, which are refused without a certificate', async () => {
  const folder = await newFolder()
  // With a signature of its own, because the app that is tested may be the one with the certificate.
  const app = await copyWithOwnId(packedApp(), folder)
  const files = join(folder, 'files')
  await run(process.execPath, ['build/downloads.mjs', app, files])
  expect((await readdir(files)).sort()).toEqual([`${NAME}.dmg`, `${NAME}.zip`, 'update.json'])

  // People drag the app to the folder beside it.
  const disk = join(folder, 'disk')
  await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', disk, join(files, `${NAME}.dmg`)])
  try {
    expect((await readdir(disk)).filter((name) => !name.startsWith('.')).sort()).toEqual(['Applications', 'HiggsFlow.app'])
    expect(await readlink(join(disk, 'Applications'))).toBe('/Applications')
  } finally {
    // The Mac often still looks at the new disk itself.
    await expect.poll(() => run('hdiutil', ['detach', '-force', disk]).then(() => 'detached', String), { interval: 1_000, timeout: 30_000 }).toBe('detached')
  }

  // Electron's updater reads this, and refuses an archive that differs from it.
  const archive = join(files, `${NAME}.zip`)
  expect(JSON.parse(await readFile(join(files, 'update.json'), 'utf8'))).toEqual({
    currentRelease: version,
    releases: [{ version, updateTo: {
      version, name: `HiggsFlow ${version}`,
      url: `https://github.com/dk2la/higgsflow/releases/download/v${version}/${NAME}.zip`,
      sha256: createHash('sha256').update(await readFile(archive)).digest('hex'), size: (await stat(archive)).size, minimumSystemVersion: '13.0',
    } }],
  })

  // The app is whole in both, but the Mac knows neither the developer nor that Apple has seen it. So nothing would be released.
  const { code, said } = await check(files)
  expect(code).toBe(1)
  expect(said.split('\n').filter((line) => /^(Accepted|REFUSED)/.test(line))).toEqual([
    `REFUSED  ${NAME}.dmg: codesign`,
    `REFUSED  ${NAME}.dmg: spctl`,
    `REFUSED  ${NAME}.dmg: stapler`,
    `Accepted ${NAME}.dmg, HiggsFlow.app: codesign`,
    `REFUSED  ${NAME}.dmg, HiggsFlow.app: spctl`,
    `REFUSED  ${NAME}.dmg, HiggsFlow.app: stapler`,
    `Accepted ${NAME}.zip, HiggsFlow.app: codesign`,
    `REFUSED  ${NAME}.zip, HiggsFlow.app: spctl`,
    `REFUSED  ${NAME}.zip, HiggsFlow.app: stapler`,
  ])
  // On a Mac where its check is switched off, a release would not be checked either.
  expect(said).toContain('HiggsFlow.app: rejected')
}, 180_000)
