import { spawn } from 'node:child_process'
import { basename } from 'node:path'
import { noteError } from '../shared/errorNotes'
import { messageOf } from '../shared/messageOf'
import type { Programs } from './programs'

/** What Blender ends with when the script fails. It then does not stay open with nothing in it. */
const FAILED = 1

/**
 * Starts Blender with the content of a 3D file in an empty scene, so that the file itself stays as it is. `script` is the path of
 * `importIntoBlender.py`. Blender goes on when HiggsFlow is closed. Answers once Blender is: with why the file was not in it, for
 * the user, or `null`.
 */
export async function openInBlender(path: string, programs: Pick<Programs, 'toStart'>, script: string): Promise<string | null> {
  let start
  try {
    start = await programs.toStart('blender')
  } catch (error) {
    return messageOf(error)
  }
  try {
    // The path is an argument of its own, after everything Blender itself reads. No shell sees it, and it is in no script.
    const args = ['--python-exit-code', String(FAILED), '--python', script, '--', path]
    const blender = spawn(start.file, args, { env: start.env, stdio: 'ignore', detached: true })
    const exit = await new Promise<number | null>((resolve, reject) => blender.on('error', reject).on('exit', resolve))
    if (!exit) return null
    noteError('Blender did not import a 3D model', null, { exit })
    return `Blender could not import “${basename(path)}”. The file may be damaged, or Blender is older than version 3.6.`
  } catch (error) {
    noteError('Blender could not be started', error)
    return 'Blender could not be started. Install it again, or choose another one under "Installed programs" in the command menu (⌘K).'
  }
}
