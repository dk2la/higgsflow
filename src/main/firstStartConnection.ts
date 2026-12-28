import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, ipcMain } from 'electron'
import { FIRST_START_END, FIRST_START_IS_DUE } from '../shared/connection'
import { noteError } from '../shared/errorNotes'

/**
 * Remembers that the user was led through the first start or skipped it, so that the window does not begin with it again. That is
 * about this Mac and not about a Project: it is kept outside the database, and restoring a backup does not bring it back.
 */
export function connectFirstStart(): void {
  const over = join(app.getPath('userData'), 'first-start-over')
  ipcMain.handle(FIRST_START_IS_DUE, () => !existsSync(over))
  ipcMain.on(FIRST_START_END, () => {
    // Not worth a message if it fails: the next start then begins with it once more.
    writeFile(over, '').catch((error: unknown) => noteError('That the first start is over was not remembered', error))
  })
}
