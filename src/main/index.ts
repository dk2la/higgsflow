import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { app, BrowserWindow, net } from 'electron'
import { noteError } from '../shared/errorNotes'
import { notYet } from '../shared/notYet'
import { connectAgents } from './agents'
import { openChat } from './chat'
import { connectChat, showInWindow } from './chatConnection'
import { openData } from './data'
import { connectErrors } from './errorsConnection'
import { connectFileDialogs } from './fileDialogs'
import { higgsfieldCli } from './higgsfield'
import { connectHiggsfield } from './higgsfieldConnection'
import { allowMediaProtocol, serveMedia } from './mediaProtocol'
import { setMenu } from './menu'
import { connectPreviews } from './previews'
import { findPrograms, onlyIn, placesOnMac } from './programs'
import { connectPrograms } from './programsConnection'
import { saveBeforeClosing } from './saveBeforeClosing'
import { connectFinder } from './showInFinder'
import { moveToFolder, moveToSystemTrash } from './systemTrash'
import { answerForTheWeb } from './unseenWeb'
import { connectWindow } from './windowConnection'

/** Tests run the app unseen: no window, no Dock icon, no sound, and the focus stays where the user is working. */
const unseen = process.env.HIGGSFLOW_UNSEEN === '1'
if (unseen && process.platform === 'darwin') app.setActivationPolicy('prohibited')

/** Not thrown: Electron would show the error in a dialog. */
function refuseToStart(reason: string): never {
  // oxlint-disable-next-line no-console -- only tests get here, and nothing of the user's may be touched
  console.error(reason)
  process.exit(1)
}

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
  saveBeforeClosing(window)
  window.webContents.setAudioMuted(unseen)

  const devServer = process.env.ELECTRON_RENDERER_URL
  if (devServer) void window.loadURL(devServer)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

// Tests start from an empty profile instead of the user's boards.
if (process.env.HIGGSFLOW_USER_DATA) app.setPath('userData', process.env.HIGGSFLOW_USER_DATA)
else if (unseen) refuseToStart('HIGGSFLOW_UNSEEN needs HIGGSFLOW_USER_DATA, so that a test never opens the data of the user')

/** Where the user finds the files of the Projects. */
const usersFiles = join(homedir(), 'HiggsFlow')
const filesFolder = resolve(process.env.HIGGSFLOW_FILES || usersFiles)
if (unseen && (filesFolder + sep).toLowerCase().startsWith((usersFiles + sep).toLowerCase())) {
  refuseToStart('HIGGSFLOW_UNSEEN needs HIGGSFLOW_FILES, another folder than ~/HiggsFlow, so that a test never writes to the files of the user')
}

/** Our stand-ins say in their first lines what they are. Any other program of that name could be the real one. */
const isStandIn = (program: string) => readFileSync(program, 'latin1').slice(0, 200).includes("HiggsFlow's stand-in")
/** The one for Higgsfield's CLI has to be there. Without Claude Code there is only no chat. */
function holdsStandIns(folder: string): boolean {
  const [higgsfield, claude] = [join(folder, 'higgsfield'), join(folder, 'claude')]
  return existsSync(higgsfield) && isStandIn(higgsfield) && (!existsSync(claude) || isStandIn(claude))
}
/** The only folder in which a test lets the app look for programs. */
const standIns = process.env.HIGGSFLOW_PROGRAMS
if (unseen && !(standIns && holdsStandIns(standIns))) {
  refuseToStart("HIGGSFLOW_UNSEEN needs HIGGSFLOW_PROGRAMS, a folder with the stand-in for Higgsfield's CLI and no real Claude Code, so that a test never spends the Credits of the user or uses their plan")
}

allowMediaProtocol()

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

/**
 * Waits for the last changes to be saved and the database to be closed, then ends the process. Electron's own shutdown
 * would wait for background work of Chromium, which gets no time on a busy computer: the app hung for many seconds and
 * could not be opened again. `app.exit()` goes the same way, and no timer runs meanwhile. By now the windows are closed.
 * One is closed after the other, whether or not that works.
 */
function closeBeforeQuitting(all: { close(): Promise<void> }[]): void {
  app.on('will-quit', async (event) => {
    event.preventDefault()
    for (const each of all) await each.close().catch((error: unknown) => noteError('Something was not closed', error))
    process.kill(process.pid, 'SIGKILL')
  })
}

function start(showErrorNotes: () => void): void {
  if (unseen) answerForTheWeb(join(standIns!, 'files'))
  setMenu([{ label: 'Show error notes in Finder', click: showErrorNotes }])
  const programs = findPrograms(join(app.getPath('userData'), 'programs.json'), standIns ? onlyIn(resolve(standIns)) : placesOnMac())
  const higgsfield = higgsfieldCli(programs)
  const folder = join(app.getPath('userData'), 'data')
  const data = openData(folder, {
    models: { list: higgsfield.listModels, get: higgsfield.getModel },
    generator: {
      notYet: ({ model, settings }) => notYet({ kind: model.kind, settings }),
      price: higgsfield.price, creditsLeft: higgsfield.creditsLeft, send: higgsfield.send, follow: higgsfield.follow,
    },
    // That of Chromium, which knows the proxy and the certificates of the Mac.
    fetch: (address, init) => net.fetch(address, init),
    filesFolder,
    moveToTrash: unseen ? moveToFolder(join(app.getPath('userData'), 'Trash')) : moveToSystemTrash,
  })
  const chosenFiles = new Set<string>()
  connectWindow(data.opened, chosenFiles)
  connectFileDialogs(chosenFiles, unseen)
  connectFinder(data.opened, unseen)
  connectPrograms(programs, unseen)
  connectHiggsfield(higgsfield, () => data.opened.then((core) => core.forgetPrices(), () => {}))
  serveMedia(data.opened)
  const chat = openChat({ programs, folder: join(app.getPath('userData'), 'chat'), show: showInWindow })
  connectChat(chat, unseen)
  connectPreviews(data.opened, join(app.getPath('userData'), 'previews'))
  const agents = connectAgents(data.opened, folder, unseen)
  // The Agent in the chat must not go on without the app, and none may ask for anything once the data is closed.
  closeBeforeQuitting([chat, agents, data])
  // Lets a test act as somebody other than the user of the window.
  if (unseen) Object.assign(globalThis, { higgsflowCore: data.opened })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  app.on('second-instance', bringForward)
}

// One copy per user data folder. Two would damage the database, which the core opens as if nobody else had it.
if (app.requestSingleInstanceLock()) {
  const showErrorNotes = connectErrors(unseen)
  void app.whenReady().then(() => start(showErrorNotes))
} else app.quit()

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
