import { execFile } from 'node:child_process'
import { realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { onTestFinished } from 'vitest'

const run = promisify(execFile)

/** Without a certificate. */
const signAdHoc = (copy: string) => run('codesign', ['--force', '--deep', '--sign', '-', copy])

/**
 * Copies the app into this folder, with an id of its own. The Mac gives a file to any open copy of the app it is for, which could be
 * the one of another test or of the user. After the test the copy is ended, and forgotten by the Mac.
 */
export async function copyWithOwnId(
  app: string, folder: string, { id = 'io.github.dk2la.higgsflow.test', sign = signAdHoc }: { id?: string; sign?: (copy: string) => Promise<unknown> } = {},
): Promise<string> {
  // The Mac knows an app that is gone only by its real path.
  const copy = join(await realpath(folder), 'HiggsFlow.app')
  await run('cp', ['-Rc', app, copy])
  await run('plutil', ['-replace', 'CFBundleIdentifier', '-string', id, join(copy, 'Contents/Info.plist')])
  // Apple's ticket, if it has one, belongs to the signature it had.
  await rm(join(copy, 'Contents/CodeResources'), { force: true })
  // All of it anew: parts that were signed with a certificate would not go together with an app without one.
  await sign(copy)
  onTestFinished(async () => {
    // It fails if none is open any more, which is usual.
    await run('pkill', ['-KILL', '-f', copy]).catch(() => {})
    // Deleted first: a copy that the Mac was still starting would make itself known again.
    await rm(copy, { recursive: true, force: true })
    await run('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-u', copy])
      // The Mac does not know a copy that was never opened.
      .catch((error: Error) => { if (!error.message.includes('-10814')) throw error })
  })
  return copy
}

/**
 * Opens the files with the app as Finder does: in the copy that is open, or in one that the Mac starts for them. Only that one
 * gets the environment and the arguments.
 */
export async function openWith(app: string, files: string[], environment: Record<string, string>, args: string[] = []): Promise<void> {
  // Otherwise the app would start in a window, with the data of the user.
  if (environment.HIGGSFLOW_UNSEEN !== '1') throw new Error('The app would not run unseen')
  const variables = Object.entries(environment).flatMap(([name, value]) => ['--env', `${name}=${value}`])
  await run('open', ['-g', ...variables, '-a', app, ...files, ...(args.length ? ['--args', ...args] : [])])
}
