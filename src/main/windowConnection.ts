import { BrowserWindow, ipcMain } from 'electron'
import type { Core } from '../core'
import type { AskedAction } from '../core/actions'
import type { Actor, Outcome } from '../shared/changes'
import {
  CORE_CHANGE, CORE_PICTURE, CORE_REDO, CORE_REFRESH_MODELS, CORE_RUN, CORE_SNAPSHOT, CORE_UNDO, CORE_USE_PROJECT, type SnapshotAnswer,
} from '../shared/connection'

const failure = (error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) })

/** Lets the window run Actions as the user, read snapshots and hear of every change. The core may still be opening. */
export function connectWindow(opening: Promise<Core>): void {
  const asUser = (work: (core: Core, user: Actor) => Promise<Outcome>): Promise<Outcome> =>
    opening.then((core) => work(core, { kind: 'user' })).catch(failure)
  ipcMain.handle(CORE_RUN, (_event, asked: AskedAction[]) => asUser((core, user) => core.runTogether(user, asked)))
  ipcMain.handle(CORE_UNDO, (_event, projectId: string | null, seen: number) => asUser((core, user) => core.undo(user, projectId, seen)))
  ipcMain.handle(CORE_REDO, (_event, projectId: string | null) => asUser((core, user) => core.redo(user, projectId)))
  ipcMain.handle(CORE_SNAPSHOT, async (): Promise<SnapshotAnswer> => {
    try {
      return { ok: true, snapshot: await (await opening).snapshot() }
    } catch (error) {
      return failure(error)
    }
  })
  ipcMain.handle(CORE_PICTURE, async (_event, id: unknown) => (await opening).picture(String(id)))
  ipcMain.handle(CORE_REFRESH_MODELS, () => opening.then((core) => core.refreshModels(), () => false))
  // Not worth a message if it fails: the next start then opens another Project.
  ipcMain.on(CORE_USE_PROJECT, (_event, id: unknown) => {
    opening.then((core) => core.useProject(String(id))).catch((error: unknown) => console.error('The open Project was not remembered', error))
  })
  opening.then(
    (core) => core.onChange((change) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CORE_CHANGE, change)
    }),
    (error: unknown) => console.error('The data could not be opened', error),
  )
}
