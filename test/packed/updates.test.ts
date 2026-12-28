import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it, onTestFinished } from 'vitest'
import { boardShown, newProfile, openApp, packedApp, unseenEnv } from '../app/open'
import { releasesStandIn, type ReleasesStandIn } from '../standIn/releases'
import { homeOfItsOwn, madeUpSecrets, smallApp } from './certificate'
import { copyWithOwnId } from './finder'

/**
 * Replaces copies of the packed app, signed with certificates of nobody. The new versions only look like the app: the Mac starts them
 * without the environment of the test, and the real one would then open the data of the user.
 */
const run = promisify(execFile)
let folder: string
let home: Record<string, string>
let github: ReleasesStandIn
let secrets: Record<'developer' | 'somebody', Record<string, string>>

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'higgsflow-updates-')))
  home = await homeOfItsOwn(folder)
  secrets = { developer: await madeUpSecrets(folder, 'Developer'), somebody: await madeUpSecrets(folder, 'Somebody') }
  github = await releasesStandIn()
})
afterAll(async () => {
  await github.close()
  await rm(folder, { recursive: true, force: true })
})

const SIGN = `
import { withCertificate } from './build/certificate.mjs'
import { run } from './build/run.mjs'
await withCertificate(({ identity, keychain }) =>
  run('codesign', ['--force', '--deep', '--timestamp=none', '--sign', identity, '--keychain', keychain, process.argv[1]]))
`
const sign = (app: string, who: keyof typeof secrets = 'developer') =>
  run(process.execPath, ['--input-type=module', '--eval', SIGN, app], { env: { ...process.env, ...home, ...secrets[who] } })

/** A copy of the packed app from the developer. It has an id that no other test has, because the Mac installs by the id. */
async function installed() {
  const place = await mkdtemp(join(folder, 'installed-'))
  const id = `io.github.dk2la.higgsflow.test.${randomUUID()}`
  const app = await copyWithOwnId(packedApp(), place, { id, sign })
  // The Mac keeps the name of the program that installs, also when that is done.
  onTestFinished(() => run('launchctl', ['remove', `${id}.ShipIt`]).then(() => {}, () => {}))
  const versionNow = async () => (await run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(app, 'Contents/Info.plist')])).stdout.trim()
  return {
    app, versionNow,
    /** A newer version for it, which writes into `started` when it is started after a restart. `change` is done after it was signed. */
    async newer({ version = '99.1.0', by = 'developer', change }: { version?: string; by?: keyof typeof secrets; change?: (app: string) => Promise<void> } = {}): Promise<Buffer> {
      const made = await mkdtemp(join(folder, 'newer-'))
      const newer = join(made, 'HiggsFlow.app')
      await smallApp(newer, { id, version })
      // The program that replaced the app starts this one, which starts the app.
      const squirrel = join(newer, 'Contents/Frameworks/Squirrel.framework')
      await smallApp(join(made, 'Part.app'), { id: 'org.example.part' })
      await mkdir(join(squirrel, 'Resources'), { recursive: true })
      await run('cp', [join(made, 'Part.app/Contents/MacOS/HiggsFlow'), join(squirrel, 'HiggsFlow')])
      await run('cp', [join(made, 'Part.app/Contents/Info.plist'), join(squirrel, 'Resources/Info.plist')])
      await writeFile(join(squirrel, 'Resources/ShipIt'), `#!/bin/sh\necho "$2" > '${join(place, 'started')}'\n`)
      await chmod(join(squirrel, 'Resources/ShipIt'), 0o755)
      await sign(newer, by)
      await change?.(newer)
      await run('ditto', ['-c', '-k', '--norsrc', '--noqtn', '--keepParent', newer, join(made, 'new.zip')])
      return readFile(join(made, 'new.zip'))
    },
    /** What the last installation left to read, once it is over. */
    done: () => expect.poll(() => readFile(join(home.HOME!, `Library/Caches/${id}.ShipIt/ShipIt_stderr.log`), 'utf8').catch(() => ''), { timeout: 60_000 })
      .toContain('Installation completed successfully'),
    /** Which app was started, if any. The Mac may name it by a shorter path. */
    started: () => readFile(join(place, 'started'), 'utf8').then((text) => realpath(text.trim()), () => null),
  }
}

async function start(app: string): Promise<{ running: ElectronApplication; page: Page; install: (archive: Buffer) => Promise<object> }> {
  const { profile } = await newProfile()
  const { app: running, page } = await openApp(profile, [], {
    program: { file: join(app, 'Contents/MacOS/HiggsFlow'), args: [] }, env: { ...unseenEnv(profile), ...home, HIGGSFLOW_UPDATES: github.address },
  })
  await boardShown(page)
  return {
    running, page,
    install(archive) {
      github.publish('99.1.0', { archive })
      return page.evaluate(async () => {
        await window.higgsflow.lookForUpdate()
        await window.higgsflow.installUpdate()
        return window.higgsflow.updates()
      })
    },
  }
}

const ended = (app: ElectronApplication) => new Promise((resolve) => app.process().once('exit', resolve))

it('refuses a version from somebody else, a damaged and an older one, goes on, and is replaced when the user quits', async () => {
  const { app, versionNow, newer, done, started } = await installed()
  const before = await versionNow()
  const { running, page, install } = await start(app)
  const COULD_NOT = 'HiggsFlow could not install this version.'
  const NOT_FROM = 'What was downloaded is not from the developer of HiggsFlow, so it was not installed.'
  for (const [what, archive, problem] of [
    ['from somebody else', await newer({ by: 'somebody' }), NOT_FROM],
    ['changed after it was signed', await newer({ change: (app) => writeFile(join(app, 'Contents/MacOS/HiggsFlow'), '#!/bin/sh\n') }), NOT_FROM],
    ['no archive', Buffer.from('This is no archive.'), COULD_NOT],
    ['older', await newer({ version: '0.1.0' }), COULD_NOT],
  ] as const) {
    expect(await install(archive), what).toMatchObject({ fromSource: false, step: 'none', problem, release: { version: '99.1.0' } })
  }
  expect(await versionNow()).toBe(before)
  // The Board still takes Actions.
  await page.keyboard.press('t')
  await expect.poll(() => page.locator('.react-flow__node').count()).toBeGreaterThan(1)

  expect(await install(await newer())).toMatchObject({ step: 'ready', problem: null })
  expect(await versionNow()).toBe(before)
  const end = ended(running)
  await running.evaluate(({ app }) => app.quit())
  await end
  await done()
  expect(await versionNow()).toBe('99.1.0')
  // The user quit, so nothing is started.
  expect(await started()).toBeNull()
}, 240_000)

it('restarts as the new version when the user wants that', async () => {
  const { app, versionNow, newer, started } = await installed()
  const { running, page, install } = await start(app)
  expect(await install(await newer())).toMatchObject({ step: 'ready', problem: null })
  const end = ended(running)
  await page.evaluate(() => void window.higgsflow.restartToUpdate())
  await end
  await expect.poll(started, { timeout: 60_000 }).toBe(app)
  expect(await versionNow()).toBe('99.1.0')
}, 240_000)

it('does not look for versions without a certificate', async () => {
  const app = await copyWithOwnId(packedApp(), await mkdtemp(join(folder, 'without-')))
  const before = github.requests.length
  const { install, running } = await start(app)
  expect(await install(Buffer.from('new'))).toMatchObject({ fromSource: true, step: 'none', release: null, problem: null })
  expect(github.requests).toHaveLength(before)
  await running.close()
}, 120_000)
