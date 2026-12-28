import { ipcMain } from 'electron'
import type { Core } from '../core'
import { BLENDER_OPEN } from '../shared/connection'
import { openInBlender } from './blender'
// Blender cannot read in the archive of the packed app, so this file is beside it (build/pack.mjs).
import script from './importIntoBlender.py?asset&asarUnpack'
import type { Programs } from './programs'
import { FILE_IS_MISSING } from './showInFinder'

/** Lets the window open a 3D Result in Blender. No Action, and nothing for Agents: it changes nothing in a Project and starts a program of the user. */
export function connectBlender(opening: Promise<Core>, programs: Programs): void {
  ipcMain.handle(BLENDER_OPEN, async (_event, resultId: unknown): Promise<string | null> => {
    const path = await (await opening).fileOf(String(resultId))
    return path === null ? FILE_IS_MISSING : openInBlender(path, programs, script)
  })
}
