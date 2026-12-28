import { ipcMain, shell } from 'electron'
import type { Core } from '../core'
import { FILES_SHOW, type FileToShow } from '../shared/connection'

export const FILE_IS_MISSING = 'The file of this Result is missing from the folder of the Project. It was moved, renamed or deleted.'

/** Lets the window ask for a file or folder in Finder. Answers with why it could not be shown, or `null`. */
export function connectFinder(opening: Promise<Core>, unseen: boolean): void {
  ipcMain.handle(FILES_SHOW, async (_event, { resultId, projectId }: FileToShow): Promise<string | null> => {
    const core = await opening
    const path = resultId === undefined ? await core.folderOf(String(projectId)) : await core.fileOf(String(resultId))
    if (path === null) {
      return resultId === undefined
        ? 'This Project has no folder in HiggsFlow. It gets one with its next file.'
        : FILE_IS_MISSING
    }
    showPath(path, unseen)
    return null
  })
}

/** When unseen, it only counts. */
export function showPath(path: string, unseen: boolean): void {
  if (!unseen) return shell.showItemInFolder(path)
  const test = globalThis as { shownInFinder?: string[] }
  test.shownInFinder = [...(test.shownInFinder ?? []), path]
}
