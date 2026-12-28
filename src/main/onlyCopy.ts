import { constants, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'

/** Has the Mac lock the file it opens, until this process has ended in whatever way. Node has no name for this flag. */
const O_EXLOCK = 0x20

/**
 * Whether no other copy of the app uses this folder. This one then has it until it ends. Two would damage the database, which the
 * core opens as if nobody else had it. Electron's own lock is not enough: copies reach each other through a folder for temporary
 * files, which the Mac clears after some days, and one that cannot be reached is taken for gone.
 */
export function isOnlyCopy(folder: string): boolean {
  mkdirSync(folder, { recursive: true })
  try {
    // Never closed, because that would give it up.
    openSync(join(folder, 'in-use'), constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EAGAIN') return false
    throw error
  }
}
