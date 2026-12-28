import { app, BrowserWindow, ipcMain } from 'electron'
import { FILES_OPENED, FILES_TAKE_OPENED } from '../shared/connection'

/** Project files that the user opened with the app, in Finder or in another way, and that no window has taken yet. */
const waiting: string[] = []

/** Has the window import these files as soon as it can. One that is still starting asks for them itself. */
export function importOpened(paths: string[]): void {
  waiting.push(...paths)
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(FILES_OPENED)
}

// Here and not later, because the Mac names the files that the app was started with before the app is ready.
app.on('open-file', (event, path) => {
  event.preventDefault()
  importOpened([path])
})

export const takeOpened = (): string[] => waiting.splice(0)

/** Gives the files to the window, which may then name them in an Action, like those chosen in a dialog. */
export function connectOpenedFiles(chosen: Set<string>): void {
  ipcMain.handle(FILES_TAKE_OPENED, () => {
    const paths = takeOpened()
    for (const path of paths) chosen.add(path)
    return paths
  })
}
