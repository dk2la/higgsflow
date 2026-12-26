import { mkdir, rename } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { shell } from 'electron'

/** Moves a file or folder to the Trash of the Mac. */
export const moveToSystemTrash = (path: string): Promise<void> => shell.trashItem(path)

/** Stands in for it when the app runs unseen: whatever is deleted then goes into this folder. */
export const moveToFolder = (folder: string) => async (path: string): Promise<void> => {
  const place = join(folder, crypto.randomUUID())
  await mkdir(place, { recursive: true })
  await rename(path, join(place, basename(path)))
}
