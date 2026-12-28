import { app, BrowserWindow, ipcMain, session } from 'electron'
import {
  UPDATES_CHANGE, UPDATES_INSTALL, UPDATES_LOOK, UPDATES_LOOK_BY_ITSELF, UPDATES_RESTART, UPDATES_STATE, UPDATES_STOP,
} from '../shared/connection'
import { installerOf } from './installer'
import { openUpdates, type Installer } from './updates'

/** Tells anybody what the newest release is. One that is still a draft is not told. */
const GITHUB = 'https://api.github.com/repos/dk2la/higgsflow/releases/latest'

/** For tests of the app from its source, which cannot be replaced: it takes every version, and only ends the app. */
const standInInstaller: Installer = { check: async () => {}, prepare: async () => {}, restart: async () => app.quit() }

/**
 * Lets the user see which version runs, and get a newer one. This is no Action: it changes no Project, and Agents cannot do it.
 * `idle` resolves when ending the app would break nothing off, and `bringBack` shows the window again when the app was to end and did not.
 */
export function connectUpdates({ idle, bringBack, unseen }: { idle(calledOff: AbortSignal): Promise<void>; bringBack(): void; unseen: boolean }): { close(): Promise<void> } {
  /** Another place to look at, for tests and for trying a release before it is published. A test without one never looks. */
  const elsewhere = process.env.HIGGSFLOW_UPDATES
  const installer = async (): Promise<Installer | null> => {
    if (unseen && !elsewhere) return null
    return unseen && !app.isPackaged ? standInInstaller : installerOf(bringBack)
  }
  // In memory, and nothing else uses it. So there is no cookie that could tell one Mac from another.
  const { fetch } = session.fromPartition('updates')

  const opened = installer().then((installer) => {
    const updates = openUpdates({
      version: app.getVersion(), macOS: process.getSystemVersion(), address: elsewhere || GITHUB, folder: app.getPath('userData'), installer, idle,
      fetch: fetch as typeof globalThis.fetch,
    })
    updates.onChange((state) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(UPDATES_CHANGE, state)
    })
    return updates
  })
  ipcMain.handle(UPDATES_STATE, async () => (await opened).state())
  ipcMain.handle(UPDATES_LOOK, async () => (await opened).look())
  ipcMain.handle(UPDATES_LOOK_BY_ITSELF, async (_event, on: unknown) => (await opened).lookByItself(on === true))
  ipcMain.handle(UPDATES_INSTALL, async () => (await opened).install())
  ipcMain.handle(UPDATES_RESTART, async () => (await opened).restart())
  ipcMain.handle(UPDATES_STOP, async () => (await opened).stop())
  return { close: async () => (await opened).close() }
}
