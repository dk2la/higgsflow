import { BrowserWindow, ipcMain } from 'electron'
import type { Core } from '../core'
import type { Outcome } from '../shared/changes'
import { CORE_CHANGE, CORE_RUN, CORE_SNAPSHOT, type SnapshotAnswer } from '../shared/connection'

const failure = (error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) })

/** Lets the window run Actions as the user, read snapshots and hear of every change. The core may still be opening. */
export function connectWindow(opening: Promise<Core>): void {
  ipcMain.handle(CORE_RUN, async (_event, action: unknown, input: unknown): Promise<Outcome> => {
    try {
      return await (await opening).run({ kind: 'user' }, String(action), input)
    } catch (error) {
      return failure(error)
    }
  })
  ipcMain.handle(CORE_SNAPSHOT, async (): Promise<SnapshotAnswer> => {
    try {
      return { ok: true, snapshot: await (await opening).snapshot() }
    } catch (error) {
      return failure(error)
    }
  })
  opening.then(
    (core) => core.onChange((change) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CORE_CHANGE, change)
    }),
    (error: unknown) => console.error('The data could not be opened', error),
  )
}
