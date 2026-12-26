import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { getModel, listModels } from './higgsfield'

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'HiggsFlow',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0a0a0a',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs') },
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

void app.whenReady().then(() => {
  ipcMain.handle('models:list', () => listModels())
  ipcMain.handle('models:get', (_event, id: unknown) => getModel(id))
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
