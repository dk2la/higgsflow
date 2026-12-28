import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { withDiskImage } from './diskImage.mjs'
import { attempt, run } from './run.mjs'

/**
 * `node build/check.mjs <folder>` asks the Mac's own programs whether they accept what `build/downloads.mjs` made, as they would be
 * asked on the Mac of somebody who downloads it. It fails if one of them does not, so without a certificate it always does.
 */

const files = resolve(process.argv[2])
let refused = false

async function ask(what, name, [program, ...args], expected = '') {
  const { ok, said } = await attempt(program, args)
  const accepted = ok && said.includes(expected)
  process.stdout.write(`${accepted ? 'Accepted' : 'REFUSED '} ${what}: ${name}\n`)
  if (!accepted) process.stdout.write(`${said.replace(/^/gm, '    ')}\n`)
  refused ||= !accepted
}

/** `type` is what the user does with it, in the words of `spctl`. */
async function check(what, path, type) {
  await ask(what, 'codesign', ['codesign', '--verify', '--deep', '--strict', '--verbose=2', path])
  // It decides what the user sees when they open it. On a Mac where that is switched off it accepts everything, but names no source.
  await ask(what, 'spctl', ['spctl', '--assess', ...type, '-vv', path], 'source=Notarized Developer ID')
  // With the ticket on it, it also opens on a Mac without a connection.
  await ask(what, 'stapler', ['xcrun', 'stapler', 'validate', path])
}
const checkApp = (file, path) => check(`${file}, HiggsFlow.app`, path, ['--type', 'execute'])

const names = await readdir(files)
const only = (ending) => {
  const found = names.filter((name) => name.endsWith(ending))
  if (found.length !== 1) throw new Error(`${files} has ${found.length} files that end with ${ending}, and not one`)
  return found[0]
}
const image = only('.dmg')
const archive = only('.zip')

const folder = await realpath(await mkdtemp(join(tmpdir(), 'higgsflow-check-')))
try {
  await check(image, join(files, image), ['--type', 'open', '--context', 'context:primary-signature'])
  await withDiskImage(join(files, image), (disk) => checkApp(image, join(disk, 'HiggsFlow.app')))
  await run('ditto', ['-x', '-k', join(files, archive), folder])
  await checkApp(archive, join(folder, 'HiggsFlow.app'))
} finally {
  await rm(folder, { recursive: true, force: true })
}
if (refused) process.exitCode = 1
