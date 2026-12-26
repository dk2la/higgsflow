import { statfs } from 'node:fs/promises'
import { Refusal } from './refusal'

/**
 * PGlite never returns when it cannot write its log, which would freeze the app. It adds to the log 16 MB at a time,
 * so an Action needs a few times that much free space before it may start.
 */
const NEEDED = 64 * 1024 * 1024

export const freeSpaceOf = async (folder: string): Promise<number> => {
  const { bavail, bsize } = await statfs(folder)
  return bavail * bsize
}

export const isAlmostFull = (freeSpace: number): boolean => freeSpace < NEEDED

export function needSpace(freeSpace: number): void {
  if (isAlmostFull(freeSpace)) {
    throw new Refusal('The change was not saved because the disk is almost full. Free some space and try again.')
  }
}
