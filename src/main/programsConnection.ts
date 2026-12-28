import { BrowserWindow, ipcMain } from 'electron'
import { PROGRAMS_CHOOSE, PROGRAMS_FIND, PROGRAMS_FORGET, PROGRAMS_GONE, PROGRAMS_LOOK_AGAIN } from '../shared/connection'
import { PROGRAM_NAMES, type ProgramId } from '../shared/programs'
import { askForFile } from './fileDialogs'
import type { Programs } from './programs'

/**
 * Lets the window show where the programs of others are, and the user choose one. The window never names a place itself, because
 * what is there will be started. For the same reason this is no Action, which Agents could do.
 */
export function connectPrograms(programs: Programs, unseen: boolean): void {
  const choose = (id: ProgramId, path: string | null): Promise<string | null> =>
    programs.choose(id, path).then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)))
  ipcMain.handle(PROGRAMS_FIND, (_event, id: unknown) => programs.find(known(id)))
  ipcMain.handle(PROGRAMS_LOOK_AGAIN, () => programs.lookAgain())
  ipcMain.handle(PROGRAMS_GONE, () => programs.gone())
  ipcMain.handle(PROGRAMS_FORGET, (_event, id: unknown) => choose(known(id), null))
  ipcMain.handle(PROGRAMS_CHOOSE, async (event, asked: unknown): Promise<string | null> => {
    const id = known(asked)
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return null
    const title = `Where is ${PROGRAM_NAMES[id]}?`
    const path = await askForFile(window, {
      title,
      message: title,
      buttonLabel: 'Choose',
      // Commands are often in hidden folders, and as a link that stays when an update moves the program itself.
      properties: ['openFile', 'showHiddenFiles', 'noResolveAliases'],
    }, unseen)
    return path === null ? null : choose(id, path)
  })
}

function known(id: unknown): ProgramId {
  if (typeof id === 'string' && Object.hasOwn(PROGRAM_NAMES, id)) return id as ProgramId
  throw new Error('Not a program HiggsFlow knows')
}
