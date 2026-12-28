import { execFile } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, expect, it } from 'vitest'

const run = promisify(execFile)
let folder: string
let secrets: Record<string, string>

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'higgsflow-certificate-')))
  // Stands in for the home folder of the user, whose own keychains then nobody sees or changes.
  for (const name of ['home/Library/Preferences', 'home/Library/Keychains', 'temporary']) await mkdir(join(folder, name), { recursive: true })
  // A certificate of nobody, thrown away after the test. The Mac has a program for that which writes it as Keychain Access does.
  const [key, certificate, both] = ['key.pem', 'certificate.pem', 'both.p12'].map((name) => join(folder, name)) as [string, string, string]
  await writeFile(join(folder, 'openssl.cnf'), [
    '[req]', 'distinguished_name = name', 'x509_extensions = use', 'prompt = no', '[name]', 'CN = Nobody',
    '[use]', 'basicConstraints = critical,CA:false', 'keyUsage = critical,digitalSignature', 'extendedKeyUsage = critical,codeSigning',
  ].join('\n'))
  await run('/usr/bin/openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-config', join(folder, 'openssl.cnf'), '-keyout', key, '-out', certificate,
  ])
  await run('/usr/bin/openssl', ['pkcs12', '-export', '-inkey', key, '-in', certificate, '-out', both, '-passout', 'pass:made up & "quoted"'])
  secrets = {
    DEVELOPER_ID_CERTIFICATE: await readFile(both, 'base64'), DEVELOPER_ID_PASSWORD: 'made up & "quoted"',
    NOTARY_KEY: btoa('no key'), NOTARY_KEY_ID: 'ABCDE12345', NOTARY_ISSUER_ID: '00000000-0000-4000-8000-000000000001',
  }
}, 60_000)
afterAll(() => rm(folder, { recursive: true, force: true }))

/** Runs this with `certificate`, as `build/downloads.mjs` does. */
async function withCertificate(use: string, env: Record<string, string>): Promise<{ code: number; said: string }> {
  const home = join(folder, 'home')
  const script = `
    import { withCertificate } from './build/certificate.mjs'
    import { signApp } from './build/sign.mjs'
    await withCertificate(async (certificate) => { ${use} })`
  return run(process.execPath, ['--input-type=module', '--eval', script], {
    env: { PATH: process.env.PATH, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: join(folder, 'temporary'), ...env },
  }).then(({ stdout, stderr }) => ({ code: 0, said: stdout + stderr }), ({ code, stdout, stderr }) => ({ code, said: stdout + stderr }))
}
/** What is left of the certificate and the key: nothing, whatever happened. */
const left = async () => [
  ...await readdir(join(folder, 'temporary')), ...await readdir(join(folder, 'home/Library/Keychains')),
  ...(await run('security', ['list-keychains'], { env: { HOME: join(folder, 'home') } })).stdout.split('\n').filter((line) => line.includes(folder)),
]

it('signs with the certificate of the release, which is gone afterwards', async () => {
  const app = join(folder, 'Small.app')
  await mkdir(join(app, 'Contents/MacOS'), { recursive: true })
  await copyFile('/usr/bin/true', join(app, 'Contents/MacOS/Small'))
  await chmod(join(app, 'Contents/MacOS/Small'), 0o755)
  await writeFile(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
    <key>CFBundleIdentifier</key><string>io.github.dk2la.higgsflow.test</string><key>CFBundleExecutable</key><string>Small</string>
  </dict></plist>`)
  // The secrets are out of reach for the programs that are started.
  const { code, said } = await withCertificate(`
    await signApp(${JSON.stringify(app)}, certificate)
    console.log('Still there: ' + Object.keys(process.env).filter((name) => /DEVELOPER|NOTARY/.test(name)))`, secrets)
  expect({ code, said }).toEqual({ code: 0, said: expect.stringMatching(/^The certificate runs out on \d+ \w+ \d{4}\.\nStill there: \n$/) })
  await run('codesign', ['--verify', '--deep', '--strict', app])
  const signature = (await run('codesign', ['--display', '--verbose=2', '--entitlements', '-', '--xml', app]))
  expect(signature.stderr).toMatch(/flags=0x\w+\(runtime\)/)
  expect(signature.stderr).toContain('Authority=Nobody')
  // From Apple's own clock, so that the app still opens when the certificate has run out.
  expect(signature.stderr).toContain('Timestamp=')
  expect([...signature.stdout.matchAll(/<key>(.*?)<\/key>/g)].map(([, key]) => key)).toEqual(['com.apple.security.cs.allow-jit'])
  expect(await left()).toEqual([])
}, 60_000)

it('leaves nothing behind when it fails, and does not say the secrets', async () => {
  const wrong = await withCertificate('', { ...secrets, DEVELOPER_ID_PASSWORD: 'wrong password' })
  expect(wrong.code).toBe(1)
  expect(wrong.said).toContain('security import failed')
  for (const secret of ['wrong password', ...Object.values(secrets)]) expect(wrong.said).not.toContain(secret)

  const failed = await withCertificate('throw new Error("Apple says no")', secrets)
  expect(failed).toEqual({ code: 1, said: expect.stringContaining('Apple says no') })
  expect(await left()).toEqual([])

  // GitHub gives an empty text for a secret that does not exist.
  const missing = await withCertificate('', { ...secrets, NOTARY_KEY: '', NOTARY_KEY_ID: '' })
  expect(missing).toEqual({ code: 1, said: expect.stringContaining('Not set: NOTARY_KEY, NOTARY_KEY_ID') })
}, 60_000)
