import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, ipcMain } from 'electron'
import { ERRORS_KEEP, ERRORS_SHOW } from '../shared/connection'
import { keepErrorNotes, noteError, type ErrorNote } from '../shared/errorNotes'
import { errorFile } from './errorFile'
import { showPath } from './showInFinder'

/**
 * Keeps the notes about errors of the whole app in one file, also about those nobody expected, and lets the window show it in
 * Finder. Returns what does that. Nothing is sent anywhere.
 */
export function connectErrors(unseen: boolean): () => void {
  const about = `HiggsFlow ${app.getVersion()}, macOS ${process.getSystemVersion()}, ${process.arch}`
  const file = errorFile(join(app.getPath('userData'), 'HiggsFlow errors.txt'), about)
  const code = app.getAppPath() + sep
  keepErrorNotes([code, pathToFileURL(code).href], file.add)

  // Only listens: what happens then stays as it is.
  process.on('uncaughtExceptionMonitor', (error) => noteError('Something failed that nobody expected', error))
  process.on('unhandledRejection', (reason) => noteError('Something failed that nobody waited for', reason))
  app.on('render-process-gone', (_event, _window, { reason, exitCode }) => {
    if (reason !== 'clean-exit') noteError('The window stopped', undefined, { reason, exitCode })
  })
  app.on('child-process-gone', (_event, { type, reason, exitCode }) => {
    if (reason !== 'clean-exit') noteError('A part of the app stopped', undefined, { type, reason, exitCode })
  })

  const show = () => showPath(file.toShow(), unseen)
  ipcMain.on(ERRORS_KEEP, (_event, note: ErrorNote) => file.add(note))
  ipcMain.handle(ERRORS_SHOW, show)
  return show
}
