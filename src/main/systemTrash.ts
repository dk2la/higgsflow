import { mkdir, rename } from 'node:fs/promises'
import { basename, join } from 'node:path'

/** Stands in for the Trash of the Mac when the app runs unseen: whatever is deleted then goes into this folder. */
export const moveToFolder = (folder: string) => async (path: string): Promise<void> => {
  const place = join(folder, crypto.randomUUID())
  await mkdir(place, { recursive: true })
  await rename(path, join(place, basename(path)))
}
