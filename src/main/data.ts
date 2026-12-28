import { app, ipcMain } from 'electron'
import { CannotOpen, openCore, restoreBackup, type Core, type CoreOptions } from '../core'
import { APP_QUIT, DATA_PROBLEM, DATA_RESTORE, type DataProblem } from '../shared/connection'
import { noteError } from '../shared/errorNotes'

export interface Data {
  /** Stays unanswered while the data cannot be opened: the user may still restore a backup. */
  opened: Promise<Core>
  /** As the core says it. Data that is not open has nothing under way. */
  idle(calledOff: AbortSignal): Promise<void>
  /** Finishes opening or restoring first. */
  close(): Promise<void>
}

/** Opens the data. If that fails, the window tells the user, and restores a backup when the user agrees. */
export function openData(folder: string, options: CoreOptions): Data {
  let core: Core | undefined
  let open!: (core: Core) => void
  const opened = new Promise<Core>((resolve) => { open = resolve })

  async function tryToOpen(): Promise<DataProblem | null> {
    try {
      core = await openCore(folder, options)
      open(core)
      return null
    } catch (error) {
      noteError('The data could not be opened', error)
      return { reason: messageOf(error), backup: error instanceof CannotOpen ? error.backup : null }
    }
  }

  async function restore(problem: DataProblem | null): Promise<DataProblem | null> {
    if (problem?.backup == null) return problem
    try {
      await restoreBackup(folder, problem.backup, options)
    } catch (error) {
      // Opening again finds out what can be done now.
      noteError('The backup was not restored', error)
    }
    return tryToOpen()
  }

  /** The last attempt to open the data. */
  let attempt = tryToOpen()
  ipcMain.handle(DATA_PROBLEM, () => attempt)
  // Asked twice, the second time finds the data open and does nothing.
  ipcMain.handle(DATA_RESTORE, () => (attempt = attempt.then(restore)))
  ipcMain.handle(APP_QUIT, () => app.quit())

  return {
    opened,
    idle: async (calledOff) => core?.idle(calledOff),
    async close() {
      await attempt
      await core?.close()
    },
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
