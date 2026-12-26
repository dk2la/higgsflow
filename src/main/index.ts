import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { openCore, type Core } from '../core'
import { fakeGenerator } from './fakeGenerator'
import { getModel, listModels } from './higgsfield'
import { connectWindow } from './windowConnection'

/** Tests run the app unseen: no window, no Dock icon, and the focus stays where the user is working. */
const unseen = process.env.HIGGSFLOW_UNSEEN === '1'
if (unseen && process.platform === 'darwin') app.setActivationPolicy('prohibited')

function createWindow(): void {
  const window = new BrowserWindow({
    show: !unseen,
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'HiggsFlow',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0a0a0a',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), backgroundThrottling: !unseen },
  })
  // The app is one page: nothing on it may navigate away or open windows.
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const devServer = process.env.ELECTRON_RENDERER_URL
  if (devServer) void window.loadURL(devServer)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

// Tests start from an empty profile instead of the user's boards.
if (process.env.HIGGSFLOW_USER_DATA) app.setPath('userData', process.env.HIGGSFLOW_USER_DATA)
else if (unseen) throw new Error('HIGGSFLOW_UNSEEN needs HIGGSFLOW_USER_DATA, so that a test never opens the data of the user')

/** Shows the open window to a user who started the app a second time. */
function bringForward(): void {
  const [window] = BrowserWindow.getAllWindows()
  if (!window) return createWindow()
  if (unseen) {
    const test = globalThis as { timesBroughtForward?: number }
    test.timesBroughtForward = (test.timesBroughtForward ?? 0) + 1
    return
  }
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  // Without this macOS may leave the window behind the program the app was started from.
  app.focus({ steal: true })
}

/** Waits for the last changes to be saved and the database to be closed. */
function closeBeforeQuitting(opening: Promise<Core>): void {
  let closed = false
  app.on('will-quit', (event) => {
    if (closed) return
    event.preventDefault()
    void opening.then((core) => core.close()).catch((error: unknown) => console.error('The data was not closed', error)).then(() => {
      closed = true
      // The database closes without leaving this tick, in which Electron ignores another quit and the app would hang.
      setImmediate(() => app.quit())
    })
  })
}

function start(): void {
  const opening = openCore(join(app.getPath('userData'), 'data'), {
    models: { list: listModels, get: getModel },
    generator: fakeGenerator,
  })
  connectWindow(opening)
  closeBeforeQuitting(opening)
  // Lets a test act as somebody other than the user of the window.
  if (unseen) Object.assign(globalThis, { higgsflowCore: opening })
  ipcMain.handle('models:list', () => listModels())
  ipcMain.handle('models:get', (_event, id: unknown) => getModel(id))
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  app.on('second-instance', bringForward)
}

// One copy per user data folder. Two would damage the database, which the core opens as if nobody else had it.
if (app.requestSingleInstanceLock()) void app.whenReady().then(start)
else app.quit()

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
