import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { withCertificate } from './certificate.mjs'
import { hdiutil } from './diskImage.mjs'
import { run } from './run.mjs'
import { signApp } from './sign.mjs'

/**
 * `node build/downloads.mjs <app> <folder>` makes the files of a release from the packed app: a disk image for people, an archive for
 * updates, and what Electron's updater reads to find the archive.
 *
 * With `--certificate` it first signs the app with the certificate and has Apple notarise it, and then the same for the disk image.
 * It needs the secrets of the release for that.
 */

const { positionals, values } = parseArgs({ allowPositionals: true, options: { certificate: { type: 'boolean' } } })
if (positionals.length !== 2) throw new Error('Give the app and a folder for the files')
const [app, files] = positionals.map((path) => resolve(path))
const [version, minimumSystemVersion] = await Promise.all(['CFBundleShortVersionString', 'LSMinimumSystemVersion'].map(
  (key) => run('plutil', ['-extract', key, 'raw', join(app, 'Contents/Info.plist')])))
/** Says before the download for which Macs it is. */
const name = `HiggsFlow-${version}-apple-silicon`

async function makeDiskImage(certificate) {
  const image = join(files, `${name}.dmg`)
  const disk = await mkdtemp(join(tmpdir(), 'higgsflow-disk-'))
  try {
    // `-c` takes no space, where the disk can do that.
    await run('cp', ['-Rc', app, join(disk, 'HiggsFlow.app')])
    await symlink('/Applications', join(disk, 'Applications'))
    await hdiutil('create', '-volname', 'HiggsFlow', '-srcfolder', disk, '-format', 'ULFO', '-ov', image)
  } finally {
    await rm(disk, { recursive: true, force: true })
  }
  if (certificate) {
    await run('codesign', ['--sign', certificate.identity, '--keychain', certificate.keychain, '--timestamp', image])
    await certificate.notarise(image)
  }
}

async function makeArchive() {
  const archive = join(files, `${name}.zip`)
  // Without what only the disk here knows of the files, which would be files of their own in the archive.
  await run('ditto', ['-c', '-k', '--norsrc', '--noqtn', '--keepParent', app, archive])
  const feed = {
    currentRelease: version,
    releases: [{ version, updateTo: {
      version, name: `HiggsFlow ${version}`,
      url: `https://github.com/dk2la/higgsflow/releases/download/v${version}/${name}.zip`,
      sha256: createHash('sha256').update(await readFile(archive)).digest('hex'), size: (await stat(archive)).size, minimumSystemVersion,
    } }],
  }
  await writeFile(join(files, 'update.json'), `${JSON.stringify(feed, null, 2)}\n`)
}

async function make(certificate) {
  await mkdir(files, { recursive: true })
  if (certificate) {
    await signApp(app, certificate)
    // Before it is copied into both files, so that each of them has the app with its ticket.
    await certificate.notarise(app)
  }
  await Promise.all([makeDiskImage(certificate), makeArchive()])
}
await (values.certificate ? withCertificate(make) : make())
