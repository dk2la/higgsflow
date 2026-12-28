import { execFile } from 'node:child_process'
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Stands in for the home folder of the user, whose own keychains then nobody sees or changes. For the environment of a program. */
export async function homeOfItsOwn(folder: string): Promise<{ HOME: string; CFFIXED_USER_HOME: string }> {
  const home = join(folder, 'home')
  for (const name of ['Preferences', 'Keychains', 'Caches']) await mkdir(join(home, 'Library', name), { recursive: true })
  return { HOME: home, CFFIXED_USER_HOME: home }
}

/**
 * The secrets of a release with a certificate of nobody, thrown away after the test. They are what `build/certificate.mjs` takes. This
 * program of the Mac writes the certificate as Keychain Access does.
 */
export async function madeUpSecrets(folder: string, name = 'Nobody'): Promise<Record<string, string>> {
  const [settings, key, certificate, both] = ['openssl.cnf', 'key.pem', 'certificate.pem', 'both.p12']
    .map((file) => join(folder, `${name} ${file}`)) as [string, string, string, string]
  await writeFile(settings, [
    '[req]', 'distinguished_name = name', 'x509_extensions = use', 'prompt = no', '[name]', `CN = ${name}`,
    '[use]', 'basicConstraints = critical,CA:false', 'keyUsage = critical,digitalSignature', 'extendedKeyUsage = critical,codeSigning',
  ].join('\n'))
  await run('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-config', settings, '-keyout', key, '-out', certificate])
  await run('/usr/bin/openssl', ['pkcs12', '-export', '-inkey', key, '-in', certificate, '-out', both, '-passout', 'pass:made up & "quoted"'])
  return {
    DEVELOPER_ID_CERTIFICATE: await readFile(both, 'base64'), DEVELOPER_ID_PASSWORD: 'made up & "quoted"',
    NOTARY_KEY: btoa('a made-up key'), NOTARY_KEY_ID: 'ABCDE12345', NOTARY_ISSUER_ID: '00000000-0000-4000-8000-000000000001',
  }
}

/** Makes an app that does nothing, for what is about the signature and not about the app. */
export async function smallApp(app: string, { id = 'io.github.dk2la.higgsflow.test', version = '1.2.0' } = {}): Promise<void> {
  await mkdir(join(app, 'Contents/MacOS'), { recursive: true })
  await copyFile('/usr/bin/true', join(app, 'Contents/MacOS/HiggsFlow'))
  await chmod(join(app, 'Contents/MacOS/HiggsFlow'), 0o755)
  const info = {
    CFBundleIdentifier: id, CFBundleExecutable: 'HiggsFlow', CFBundlePackageType: 'APPL', CFBundleShortVersionString: version, LSMinimumSystemVersion: '13.0',
  }
  await writeFile(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${
    Object.entries(info).map(([name, value]) => `<key>${name}</key><string>${value}</string>`).join('')}</dict></plist>`)
}
