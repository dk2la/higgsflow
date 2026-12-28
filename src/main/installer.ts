import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { app, autoUpdater } from 'electron'
import { Refusal } from '../core'
import { noteError } from '../shared/errorNotes'
import type { Archive, Installer } from './updates'

/**
 * Replaces the app with the updater of Electron, which is Squirrel. It would also look for versions and download them, but its
 * requests tell which macOS the user has and keep cookies. So it gets only what the app has downloaded, as files.
 *
 * It takes a version only if that is signed as this one demands it of itself: by the same developer. When the app has ended, its
 * helper puts the new version in the place of the old one, or leaves the old one there if that does not work.
 *
 * `null` if this copy has no certificate, because it was made from the source: then nothing could be compared.
 * `bringBack` shows the window again when the app was to end and did not.
 */
export async function installerOf(bringBack: () => void): Promise<Installer | null> {
  if (process.platform !== 'darwin' || !app.isPackaged) return null
  const bundle = resolve(app.getPath('exe'), '../../..')
  if (!(await hasCertificate(bundle))) return null

  let failed: ((error: Error) => void) | undefined
  // Without a listener, Electron would throw what goes wrong later.
  autoUpdater.on('error', (error) => (failed ? failed(error) : noteError('The updater failed', error)))

  return {
    async check() {
      await access(dirname(bundle), constants.W_OK).catch((error: NodeJS.ErrnoException) => {
        // Where only an administrator may write, the Mac asks for one. But an app that was opened as it was downloaded, or from its
        // disk image, runs from a place that nobody can change.
        if (error.code === 'EROFS') throw new Refusal('HiggsFlow cannot be replaced where it is now. Quit it, move it to the Applications folder, and open it there.')
      })
    },
    async prepare(archive) {
      autoUpdater.setFeedURL({ url: feedOf(archive), serverType: 'json' })
      await new Promise<void>((done, reject) => {
        failed = reject
        autoUpdater.once('update-downloaded', () => done())
        autoUpdater.once('update-not-available', () => reject(new Error('The updater did not take it for another version')))
        autoUpdater.checkForUpdates()
      }).catch((error: Error & { domain?: string }) => {
        if (error.domain !== 'SQRLCodeSignatureErrorDomain') throw error
        noteError('A version had another signature', error)
        throw new Refusal('What was downloaded is not from the developer of HiggsFlow, so it was not installed.')
      }).finally(() => {
        failed = undefined
        autoUpdater.removeAllListeners('update-downloaded').removeAllListeners('update-not-available')
      })
    },
    restart: () => new Promise<void>((_done, reject) => {
      failed = (error) => {
        failed = undefined
        bringBack()
        reject(error)
      }
      // Closes the windows first.
      autoUpdater.quitAndInstall()
    }),
  }
}

/** What the updater wants to be told by a server. */
function feedOf({ version, path, sha256, size }: Archive): string {
  const feed = { currentRelease: version, releases: [{ version, updateTo: { version, url: pathToFileURL(path).href, sha256, size } }] }
  return `data:application/json;base64,${Buffer.from(JSON.stringify(feed)).toString('base64')}`
}

/** `npm run pack` and every build from the source sign without one: such an app runs only where it was made. */
async function hasCertificate(bundle: string): Promise<boolean> {
  try {
    const { stderr } = await promisify(execFile)('/usr/bin/codesign', ['--display', '--verbose=2', bundle])
    return !/^Signature=adhoc$/m.test(stderr)
  } catch (error) {
    noteError('The signature of the app could not be read', error)
    return false
  }
}
