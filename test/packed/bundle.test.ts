import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { packedApp } from '../app/open'

const run = promisify(execFile)
const app = packedApp()

it('has its name, its icon and the ending of Project files', async () => {
  const info = JSON.parse((await run('plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')])).stdout)
  // The Mac and the data of the user depend on the id and the type, so neither ever changes.
  expect(info).toMatchObject({
    CFBundleName: 'HiggsFlow',
    CFBundleIdentifier: 'io.github.dk2la.higgsflow',
    CFBundleDocumentTypes: [{ LSItemContentTypes: ['io.github.dk2la.higgsflow.project'] }],
    UTExportedTypeDeclarations: [{
      UTTypeIdentifier: 'io.github.dk2la.higgsflow.project', UTTypeTagSpecification: { 'public.filename-extension': ['higgsflow'] },
    }],
    ElectronSquirrelPreventDowngrades: true,
    // What the text of a release promises: build/draft.mjs.
    LSMinimumSystemVersion: '13.0',
  })
  expect((await run('lipo', ['-archs', join(app, 'Contents/MacOS/HiggsFlow')])).stdout.trim()).toBe('arm64')
  // Packing goes on without an icon if it does not find ours.
  const icon = await readFile(join(app, 'Contents/Resources', info.CFBundleIconFile))
  expect(icon.equals(await readFile('build/icon.icns'))).toBe(true)
}, 30_000)

it('is signed as a whole, and guarded by the Mac with no more exceptions than it needs', async () => {
  await run('codesign', ['--verify', '--deep', '--strict', app])
  for (const program of ['', 'Contents/Frameworks/HiggsFlow Helper (Renderer).app', 'Contents/Frameworks/HiggsFlow Helper (Plugin).app']) {
    const { stdout, stderr } = await run('codesign', ['--display', '--verbose=2', '--entitlements', '-', '--xml', join(app, program)])
    // The hardened runtime, without which Apple does not notarise it.
    expect(stderr).toMatch(/flags=0x\w+\((adhoc,)?runtime\)/)
    const exceptions = [...stdout.matchAll(/<key>(.*?)<\/key>/g)].map(([, key]) => key)
    // Without a certificate the Mac cannot tell that the parts of the app are from the same developer.
    expect(exceptions).toEqual([
      'com.apple.security.cs.allow-jit', ...(stderr.includes('Signature=adhoc') ? ['com.apple.security.cs.disable-library-validation'] : []),
    ])
  }
}, 30_000)
