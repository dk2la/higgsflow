import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { packedApp } from '../app/open'

const run = promisify(execFile)
const app = packedApp()

it('has its name, its icon and the ending of Project files, and is signed as a whole', async () => {
  const info = JSON.parse((await run('plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')])).stdout)
  // The Mac and the data of the user depend on the id and the type, so neither ever changes.
  expect(info).toMatchObject({
    CFBundleName: 'HiggsFlow',
    CFBundleIdentifier: 'io.github.dk2la.higgsflow',
    CFBundleDocumentTypes: [{ LSItemContentTypes: ['io.github.dk2la.higgsflow.project'] }],
    UTExportedTypeDeclarations: [{
      UTTypeIdentifier: 'io.github.dk2la.higgsflow.project', UTTypeTagSpecification: { 'public.filename-extension': ['higgsflow'] },
    }],
  })
  // Packing goes on without an icon if it does not find ours.
  const icon = await readFile(join(app, 'Contents/Resources', info.CFBundleIconFile))
  expect(icon.equals(await readFile('build/icon.icns'))).toBe(true)
  await run('codesign', ['--verify', '--deep', '--strict', app])
}, 30_000)
