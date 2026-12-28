import { randomBytes, X509Certificate } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { notarize } from '@electron/notarize'
import { run } from './run.mjs'

/** The secrets of the environment `release` at GitHub. CONTRIBUTING.md says what is in them. */
const SECRETS = ['DEVELOPER_ID_CERTIFICATE', 'DEVELOPER_ID_PASSWORD', 'NOTARY_KEY', 'NOTARY_KEY_ID', 'NOTARY_ISSUER_ID']

/** Takes the secrets out of the environment, so that no program that is started gets them. */
function takeSecrets() {
  const missing = SECRETS.filter((name) => !process.env[name])
  if (missing.length) throw new Error(`Not set: ${missing.join(', ')}`)
  return Object.fromEntries(SECRETS.map((name) => {
    const value = process.env[name]
    delete process.env[name]
    return [name, value]
  }))
}

/**
 * Calls `use` with the certificate in a keychain of its own, which is deleted afterwards. `certificate.notarise` has Apple check an
 * app or a disk image, waits for the answer, and puts Apple's ticket on it.
 */
export async function withCertificate(use) {
  const secrets = takeSecrets()
  const folder = await mkdtemp(join(tmpdir(), 'higgsflow-release-'))
  const keychain = join(folder, 'release.keychain-db')
  try {
    const password = randomBytes(24).toString('hex')
    await run('security', ['create-keychain', '-p', password, keychain])
    // Otherwise it locks itself after a while, and the Mac would ask for the password in a window.
    await run('security', ['set-keychain-settings', keychain])
    await run('security', ['unlock-keychain', '-p', password, keychain])
    const file = join(folder, 'certificate.p12')
    await writeFile(file, Buffer.from(secrets.DEVELOPER_ID_CERTIFICATE, 'base64'), { mode: 0o600 })
    await run('security', ['import', file, '-k', keychain, '-f', 'pkcs12', '-P', secrets.DEVELOPER_ID_PASSWORD, '-T', '/usr/bin/codesign'])
    // The same for `codesign`: it may use the key without asking.
    await run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:', '-s', '-k', password, keychain])

    const identity = /\b[0-9A-F]{40}\b/.exec(await run('security', ['find-identity', '-p', 'codesigning', keychain]))?.[0]
    if (!identity) throw new Error('DEVELOPER_ID_CERTIFICATE has no certificate with its key')
    // There may be others in it, such as Apple's own.
    const certificate = (await run('security', ['find-certificate', '-a', '-p', keychain])).match(/-----BEGIN[^]*?-----END.*/g)
      .map((text) => new X509Certificate(text)).find(({ fingerprint }) => fingerprint.replaceAll(':', '') === identity)
    const until = new Date(certificate.validTo).toLocaleDateString('en-GB', { dateStyle: 'long' })
    process.stdout.write(`The certificate runs out on ${until}.\n`)

    const key = join(folder, 'notary.p8')
    await writeFile(key, Buffer.from(secrets.NOTARY_KEY, 'base64'), { mode: 0o600 })
    return await use({
      identity,
      keychain,
      notarise: (path) => notarize({ appPath: path, appleApiKey: key, appleApiKeyId: secrets.NOTARY_KEY_ID, appleApiIssuer: secrets.NOTARY_ISSUER_ID }),
    })
  } finally {
    // It may not exist yet. Deleting only the file would leave its name with the Mac.
    await run('security', ['delete-keychain', keychain]).catch(() => {})
    await rm(folder, { recursive: true, force: true })
  }
}
