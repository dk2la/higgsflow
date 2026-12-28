import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { noteError } from '../shared/errorNotes'

/** A restart takes seconds, or until somebody typed the password of an administrator. Later the app is just opened. */
const LONGEST_RESTART_MS = 60 * 60_000

const WAITED = z.object({ at: z.number(), jobs: z.array(z.string()) })

/**
 * Beside the database and not in it: a backup may hold Jobs that waited and were sent since, such as the one that is made when the new
 * version upgrades the database.
 */
const pathIn = (folder: string) => join(folder, 'restart.json')

/** Remembers which Jobs go out after the restart that comes now. */
export async function rememberWaiting(folder: string, jobs: string[], now: number): Promise<void> {
  const path = pathIn(folder)
  await writeFile(`${path}.new`, JSON.stringify({ at: now, jobs } satisfies z.infer<typeof WAITED>))
  await rename(`${path}.new`, path)
}

/** Gives the ids of these Jobs, and only once: nothing is sent just because the app is opened. */
export async function takeWaiting(folder: string, now: number): Promise<ReadonlySet<string>> {
  try {
    const text = await readFile(pathIn(folder), 'utf8')
    await rm(pathIn(folder))
    const { at, jobs } = WAITED.parse(JSON.parse(text))
    return new Set(now >= at && now - at <= LONGEST_RESTART_MS ? jobs : [])
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') noteError('What waited for the restart is not known, so it is not sent', error)
    return new Set()
  }
}
