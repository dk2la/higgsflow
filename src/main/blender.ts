import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, openSync, readdirSync } from 'node:fs'
import { devNull } from 'node:os'
import { basename } from 'node:path'
import { noteError } from '../shared/errorNotes'
import type { Programs } from './programs'

/** What Blender ends with when the script fails. It then does not stay open with nothing in it. */
const FAILED = 1

/**
 * Starts a program that goes on when HiggsFlow is closed, and so gets nothing that is open here. On a Mac that is so by itself.
 * On Linux Electron passes on all it has: the files of Chromium, and the pipes on which whoever started HiggsFlow waits for its
 * end. There an open "nothing" takes the place of each.
 */
function startOnItsOwn(file: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  if (process.platform === 'darwin') return spawn(file, args, { env, stdio: 'ignore', detached: true })
  const open = new Set(readdirSync('/dev/fd').map(Number))
  // Opened after that, it gets the number under which the list itself was read. What is free has to stay as it is: on one of
  // those Node hears that the program cannot be started.
  const nothing = openSync(devNull, 'r+')
  try {
    const stdio = Array.from({ length: Math.max(...open) + 1 }, (_, number) => (open.has(number) ? nothing : 'ignore'))
    return spawn(file, args, { env, stdio, detached: true })
  } finally {
    closeSync(nothing)
  }
}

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
    return error instanceof Error ? error.message : String(error)
  }
  try {
    // The path is an argument of its own, after everything Blender itself reads. No shell sees it, and it is in no script.
    const args = ['--python-exit-code', String(FAILED), '--python', script, '--', path]
    const blender = startOnItsOwn(start.file, args, start.env)
    const exit = await new Promise<number | null>((resolve, reject) => blender.on('error', reject).on('exit', resolve))
    if (!exit) return null
    noteError('Blender did not import a 3D model', null, { exit })
    return `Blender could not import “${basename(path)}”. The file may be damaged, or Blender is older than version 3.6.`
  } catch (error) {
    noteError('Blender could not be started', error)
    return 'Blender could not be started. Install it again, or choose another one under "Installed programs" in the command menu (⌘K).'
  }
}
