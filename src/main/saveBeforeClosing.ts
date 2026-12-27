import { app, type BrowserWindow } from 'electron'
import { WINDOW_CLOSING, WINDOW_READY_TO_CLOSE } from '../shared/connection'

/** A window that does not answer for this long is stuck, and may not keep the app from quitting. */
const PATIENCE_MS = 5000

let quitting = false
app.on('before-quit', () => { quitting = true })

/**
 * Text is saved after a pause in typing, so the window may hold some that nobody has seen yet. Before it closes, it is
 * asked to send that. Its unload events would not do: Chromium closes a busy page without waiting for them.
 */
export function saveBeforeClosing(window: BrowserWindow): void {
  const { webContents } = window
  let asked = false
  let ready = false
  const goOn = () => {
    if (ready) return
    ready = true
    if (window.isDestroyed()) return
    // Holding the window back has also stopped the app from quitting.
    if (quitting) app.quit()
    else window.close()
  }
  window.on('close', (event) => {
    if (ready || webContents.isCrashed() || webContents.isLoadingMainFrame()) return
    event.preventDefault()
    if (asked) return
    asked = true
    webContents.ipc.once(WINDOW_READY_TO_CLOSE, goOn)
    webContents.once('render-process-gone', goOn)
    setTimeout(goOn, PATIENCE_MS)
    webContents.send(WINDOW_CLOSING)
  })
}
