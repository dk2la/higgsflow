import { BrowserWindow, ipcMain } from 'electron'
import { shownEntry, type Core } from '../core'
import type { AskedAction } from '../core/actions'
import { ACTIVITY_PAGE, type Actor, type Outcome, type Part, type ShownEntry } from '../shared/changes'
import {
  CHAT_UNDOABLE, CORE_ACTIVITY, CORE_CHANGE, CORE_IMPORT_PROTOTYPE, CORE_LOOK_FOR_JOBS, CORE_MISSING_FILES, CORE_OFFER, CORE_PART_TO_UNDO,
  CORE_PRICE, CORE_REDO, CORE_REFRESH_MODELS, CORE_REFRESH_VOICES, CORE_RUN, CORE_SNAPSHOT, CORE_UNDO, CORE_UNDO_PART, CORE_USE_PROJECT, FILES_CHOSEN,
  type SnapshotAnswer,
} from '../shared/connection'
import { noteError } from '../shared/errorNotes'
import type { OfferAsked } from '../shared/resultRuns'

const failure = (error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) })

/** The Actions that read or write a file by its path. */
const WITH_PATH = new Set<string>(['add_file', 'export_project', 'import_project'] satisfies AskedAction['action'][])

/**
 * Lets the window run Actions as the user, read snapshots and hear of every change. The core may still be opening.
 * `chosen` are the files the user gave it.
 */
export function connectWindow(opening: Promise<Core>, chosen: Set<string>): void {
  const asUser = <Answer>(work: (core: Core, user: Actor) => Promise<Answer>): Promise<Answer | ReturnType<typeof failure>> =>
    opening.then((core) => work(core, { kind: 'user' })).catch(failure)
  // What is added can be read through the media protocol, so the page may only name files the user gave it.
  ipcMain.on(FILES_CHOSEN, (_event, path: string) => { chosen.add(path) })
  ipcMain.handle(CORE_RUN, async (_event, asked: AskedAction[]) => asUser(async (core, user): Promise<Outcome> => {
    for (const { action, input } of asked) {
      if (WITH_PATH.has(action) && !('path' in input && chosen.has(input.path))) return { ok: false, reason: 'Choose the file yourself, or drag it here.' }
    }
    return core.runTogether(user, asked)
  }))
  ipcMain.handle(CORE_UNDO, (_event, projectId: string | null, seen: number) => asUser((core, user) => core.undo(user, projectId, seen)))
  ipcMain.handle(CORE_REDO, (_event, projectId: string | null) => asUser((core, user) => core.redo(user, projectId)))
  ipcMain.handle(CORE_PART_TO_UNDO, (_event, part: Part) => asUser((core, user) => core.partToUndo(user, part)))
  ipcMain.handle(CORE_UNDO_PART, (_event, part: Part, seen: string) => asUser((core, user) => core.undoPart(user, part, seen)))
  ipcMain.handle(CHAT_UNDOABLE, async (_event, conversationId: unknown) => (await opening).conversations.undoable(String(conversationId)))
  ipcMain.handle(CORE_SNAPSHOT, async (): Promise<SnapshotAnswer> => {
    try {
      return { ok: true, snapshot: await (await opening).snapshot() }
    } catch (error) {
      return failure(error)
    }
  })
  ipcMain.handle(CORE_ACTIVITY, async (_event, projectId: string | null, before?: number): Promise<ShownEntry[]> => {
    try {
      return (await (await opening).activityOf(projectId, ACTIVITY_PAGE, before)).map(shownEntry)
    } catch (error) {
      noteError('The Activity could not be read', error)
      throw error
    }
  })
  // The button shows it while the user is still working on the Node.
  ipcMain.handle(CORE_PRICE, async (_event, nodeId: unknown) => (await opening).price(String(nodeId), { unfinished: true }))
  ipcMain.handle(CORE_OFFER, async (_event, asked: OfferAsked) => (await opening).offer(asked))
  ipcMain.handle(CORE_LOOK_FOR_JOBS, async (_event, runId: unknown) => (await opening).lookForJobs(String(runId)))
  ipcMain.handle(CORE_MISSING_FILES, async (_event, projectId: unknown) => (await opening).missingFiles(String(projectId)))
  ipcMain.handle(CORE_REFRESH_MODELS, () => opening.then((core) => core.refreshModels(), () => false))
  ipcMain.handle(CORE_REFRESH_VOICES, () => opening.then((core) => core.refreshVoices(), () => false))
  // If the data cannot be opened, the window hears so when it asks for a snapshot.
  ipcMain.handle(CORE_IMPORT_PROTOTYPE, (_event, stored: unknown) => opening.then((core) => core.importPrototype(String(stored)), () => null))
  // Not worth a message if it fails: the next start then opens another Project.
  ipcMain.on(CORE_USE_PROJECT, (_event, id: unknown) => {
    opening.then((core) => core.useProject(String(id))).catch((error: unknown) => noteError('The open Project was not remembered', error))
  })
  opening.then(
    (core) => core.onChange((change) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CORE_CHANGE, change)
    }),
    (error: unknown) => noteError('The data could not be opened', error),
  )
}
