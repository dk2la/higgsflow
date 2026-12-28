import { BrowserWindow, dialog, ipcMain, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { PROJECT_FILE_EXTENSION, projectFileName } from '../core'
import { FILES_CHOOSE, type FileToChoose } from '../shared/connection'

const filters = [{ name: 'HiggsFlow Project', extensions: [PROJECT_FILE_EXTENSION.slice(1)] }]

/**
 * Lets the window ask the user for a Project file. Answers with its path, or `null` if they changed their mind. The path is also
 * added to `chosen`, the files the window may name in an Action. When unseen, `filesToChoose` answers in place of the user.
 */
export function connectFileDialogs(chosen: Set<string>, unseen: boolean): void {
  ipcMain.handle(FILES_CHOOSE, async (event, what: FileToChoose): Promise<string | null> => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return null
    const path = await (what.exportOf === undefined
      ? askForFile(window, { title: 'Import project', buttonLabel: 'Import', filters, properties: ['openFile'] }, unseen)
      : save(window, { title: 'Export project', buttonLabel: 'Export', filters, defaultPath: projectFileName(String(what.exportOf)) }))
    if (path) chosen.add(path)
    return path
  })

  /** macOS asks by itself whether to replace a file that is there. */
  async function save(window: BrowserWindow, options: SaveDialogOptions): Promise<string | null> {
    if (unseen) return answered(options)
    return (await dialog.showSaveDialog(window, options)).filePath || null
  }
}

/** The path of the file the user chose, or `null` if they changed their mind. When unseen, `filesToChoose` answers. */
export async function askForFile(window: BrowserWindow, options: OpenDialogOptions, unseen: boolean): Promise<string | null> {
  if (unseen) return answered(options)
  return (await dialog.showOpenDialog(window, options)).filePaths[0] ?? null
}

function answered(options: OpenDialogOptions | SaveDialogOptions): string | null {
  const test = globalThis as { filesToChoose?: string[]; fileDialogs?: string[] }
  test.fileDialogs = [...(test.fileDialogs ?? []), [options.title, options.defaultPath].filter(Boolean).join(': ')]
  return test.filesToChoose?.shift() ?? null
}
