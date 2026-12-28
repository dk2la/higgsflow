import { execFile } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

const run = promisify(execFile)
let folder: string
let app: string
let secrets: Record<string, string>

// Stands in for what asks Apple. It writes down what it was asked, with the key and what of the secrets it can see.
const XCRUN = `#!/bin/bash
folder="$(dirname "$0")"
words="$*"
while [ $# -gt 0 ]; do
  if [ "$1" = --key ]; then key="$(cat "$2")"; words="\${words/$2/the file with $key}"; fi
  shift
done
echo "$words$(env | grep -E '^(DEVELOPER|NOTARY)' | sed 's/=.*/ is known/')" >> "$folder/asked.txt"
case "$words" in 'notarytool submit'*) security list-keychains -d user > "$folder/keychains.txt"; cat "$folder/answer.json" ;; esac
`

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'higgsflow-certificate-')))
  // Stands in for the home folder of the user, whose own keychains then nobody sees or changes.
  for (const name of ['home/Library/Preferences', 'home/Library/Keychains', 'temporary', 'apple']) await mkdir(join(folder, name), { recursive: true })
  // It has a keychain already, which has to stay in the list of those the Mac looks into.
  await security('create-keychain', '-p', 'made up', join(folder, 'own.keychain-db'))
  await security('list-keychains', '-d', 'user', '-s', join(folder, 'own.keychain-db'))
  await writeFile(join(folder, 'apple/xcrun'), XCRUN)
  await chmod(join(folder, 'apple/xcrun'), 0o755)

  // A certificate of nobody, thrown away after the test. This program of the Mac writes it as Keychain Access does.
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
    NOTARY_KEY: btoa('a made-up key'), NOTARY_KEY_ID: 'ABCDE12345', NOTARY_ISSUER_ID: '00000000-0000-4000-8000-000000000001',
  }

  // Small, because it is about the signature and not about the app.
  app = join(folder, 'HiggsFlow.app')
  await mkdir(join(app, 'Contents/MacOS'), { recursive: true })
  await copyFile('/usr/bin/true', join(app, 'Contents/MacOS/HiggsFlow'))
  await chmod(join(app, 'Contents/MacOS/HiggsFlow'), 0o755)
  const info = { CFBundleIdentifier: 'io.github.dk2la.higgsflow.test', CFBundleExecutable: 'HiggsFlow', CFBundleShortVersionString: '1.2.0' }
  await writeFile(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${
    Object.entries(info).map(([name, value]) => `<key>${name}</key><string>${value}</string>`).join('')}</dict></plist>`)
}, 60_000)
beforeEach(() => writeFile(join(folder, 'apple/asked.txt'), ''))
afterAll(() => rm(folder, { recursive: true, force: true }))

/** The Mac's list of keychains belongs to the home folder that `HOME` names, so this never reaches the one of the user. */
const security = (...args: string[]) => run('security', args, { env: { HOME: join(folder, 'home') } })
const listed = (text: string) => text.split('\n').filter(Boolean).map((line) => line.trim().replaceAll('"', '').split('/').at(-1))

/** Makes the files of a release as the job at GitHub does. Apple gives this answer. */
async function release(env: Record<string, string>, status = 'Accepted'): Promise<{ code: number; said: string }> {
  await writeFile(join(folder, 'apple/answer.json'), JSON.stringify({ id: '00000000-0000-4000-8000-000000000002', status }))
  const home = join(folder, 'home')
  return run(process.execPath, ['build/downloads.mjs', app, join(folder, 'files'), '--certificate'], { env: {
    PATH: join(folder, 'apple') + delimiter + process.env.PATH, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: join(folder, 'temporary'), ...env,
  } }).then(({ stdout, stderr }) => ({ code: 0, said: stdout + stderr }), ({ code, stdout, stderr }) => ({ code, said: stdout + stderr }))
}
const asked = async () => (await readFile(join(folder, 'apple/asked.txt'), 'utf8')).trim().split('\n').filter((line) => !line.startsWith('--find'))
/** What is left of the certificate and the key: nothing, whatever happened. */
const left = async () => ({
  files: [...await readdir(join(folder, 'temporary')), ...await readdir(join(folder, 'home/Library/Keychains'))],
  keychains: listed((await security('list-keychains', '-d', 'user')).stdout),
})
const NOTHING = { files: [], keychains: ['own.keychain-db'] }

it('signs the app and the disk image, and has Apple notarise both, with secrets that are gone afterwards', async () => {
  expect(await release(secrets)).toEqual({ code: 0, said: expect.stringMatching(/^The certificate runs out on \d+ \w+ \d{4}\.\n$/) })
  const how = '--key the file with a made-up key --key-id ABCDE12345 --issuer 00000000-0000-4000-8000-000000000001'
  expect(await asked()).toEqual([
    expect.stringMatching(new RegExp(`^notarytool submit \\S+/HiggsFlow\\.zip ${how} --wait --output-format json$`)),
    `notarytool log 00000000-0000-4000-8000-000000000002 ${how}`,
    'stapler staple -v HiggsFlow.app',
    expect.stringMatching(new RegExp(`^notarytool submit \\S+/HiggsFlow-1\\.2\\.0-apple-silicon\\.dmg ${how} --wait --output-format json$`)),
    `notarytool log 00000000-0000-4000-8000-000000000002 ${how}`,
    'stapler staple -v HiggsFlow-1.2.0-apple-silicon.dmg',
  ])
  // Up to macOS 26 `codesign` finds the certificate only in a keychain that is in this list, although it is told which one.
  expect(listed(await readFile(join(folder, 'apple/keychains.txt'), 'utf8'))).toEqual(['release.keychain-db', 'own.keychain-db'])
  expect(await left()).toEqual(NOTHING)

  for (const signed of [app, join(folder, 'files/HiggsFlow-1.2.0-apple-silicon.dmg')]) {
    await run('codesign', ['--verify', '--deep', '--strict', signed])
    const { stderr } = await run('codesign', ['--display', '--verbose=2', signed])
    expect(stderr).toContain('Authority=Nobody')
    // From Apple's own clock, so that the app still opens when the certificate has run out.
    expect(stderr).toContain('Timestamp=')
  }
  const { stdout, stderr } = await run('codesign', ['--display', '--verbose=2', '--entitlements', '-', '--xml', app])
  expect(stderr).toMatch(/flags=0x\w+\(runtime\)/)
  expect([...stdout.matchAll(/<key>(.*?)<\/key>/g)].map(([, key]) => key)).toEqual(['com.apple.security.cs.allow-jit'])
}, 120_000)

it('fails without a file for people when Apple refuses the app or a secret is wrong, and says no secret', async () => {
  await rm(join(folder, 'files'), { recursive: true })
  const outcomes = {
    refused: await release(secrets, 'Invalid'),
    wrong: await release({ ...secrets, DEVELOPER_ID_PASSWORD: 'wrong password' }),
    // GitHub gives an empty text for a secret that does not exist.
    missing: await release({ ...secrets, NOTARY_KEY: '', NOTARY_KEY_ID: '' }),
  }
  expect(outcomes).toEqual({
    refused: { code: 1, said: expect.stringContaining('Failed to notarize') },
    wrong: { code: 1, said: expect.stringContaining('security import failed') },
    missing: { code: 1, said: expect.stringContaining('Not set: NOTARY_KEY, NOTARY_KEY_ID') },
  })
  const said = Object.values(outcomes).map((outcome) => outcome.said).join('\n')
  // The certificate is of a person, whose name does not belong into a log that everybody can read.
  for (const secret of ['Nobody', 'wrong password', ...Object.values(secrets)]) expect(said).not.toContain(secret)
  // For a failure on a Mac that nobody can look at: what it finds, and where.
  expect(outcomes.refused.said).toMatch(/security list-keychains:\n.*release\.keychain-db"\n/)
  expect(outcomes.refused.said).toMatch(/security find-identity -p codesigning:\n[^]*1\) [0-9A-F]{40} "…"/)
  expect(await readdir(join(folder, 'files'))).toEqual([])
  expect(await left()).toEqual(NOTHING)
}, 120_000)

it('refuses to change the keychains of a person', async () => {
  // Without the secrets, so that it could not do anything if it did not refuse.
  const outcome = run(process.execPath, ['build/downloads.mjs', app, join(folder, 'files'), '--certificate'], {
    env: { PATH: process.env.PATH, HOME: userInfo().homedir },
  })
  await expect(outcome).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Only a Mac of GitHub signs with the certificate') })
})
