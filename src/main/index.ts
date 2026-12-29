import { existsSync, readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { app, BrowserWindow, dialog, net, shell } from 'electron'
import { CHAT_PROGRAMS } from '../shared/chat'
import { APPROVALS_SHOW, HIGGSFIELD_SET_UP, UPDATES_SHOW } from '../shared/connection'
import { noteError } from '../shared/errorNotes'
import { connectAgents } from './agents'
import { connectApprovals } from './approvals'
import { connectBlender } from './blenderConnection'
import { openChat } from './chat'
import { connectChat, showInWindow } from './chatConnection'
import { openData } from './data'
import { connectErrors } from './errorsConnection'
import { connectFileDialogs } from './fileDialogs'
import { connectFirstStart } from './firstStartConnection'
import { higgsfieldCli } from './higgsfield'
import { connectHiggsfield } from './higgsfieldConnection'
import { allowMediaProtocol, serveMedia } from './mediaProtocol'
import { setMenu } from './menu'
import { isOnlyCopy } from './onlyCopy'
import { connectOpenedFiles, importOpened, takeOpened } from './openedFiles'
import { windowPictures } from './pictures'
import { connectPreviews } from './previews'
import { findPrograms, onlyIn, placesOnMac } from './programs'
import { connectPrograms } from './programsConnection'
import { saveBeforeClosing } from './saveBeforeClosing'
import { connectFinder } from './showInFinder'
import { moveToFolder } from './systemTrash'
import { answerForTheWeb } from './unseenWeb'
import { connectUpdates } from './updatesConnection'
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
    // Linux does not draw a hidden window all the time. It has only the walk in CI, on a screen that nobody sees.
    show: !unseen || process.platform === 'linux',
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

/** Whether it is this folder or in it. The Mac does not tell large letters from small ones. */
const isIn = (folder: string, path: string) => (path + sep).toLowerCase().startsWith((folder + sep).toLowerCase())

/**
 * Where the data is: the app from its source and the installed one share it. Electron would name the folder after the app. It
 * keeps the name from when the app was called "higgsflow", or the user would start with nothing.
 */
const userData = resolve(process.env.HIGGSFLOW_USER_DATA || join(app.getPath('appData'), 'higgsflow'))
// The home folder of the user, even if a test has given the app another one.
if (unseen && isIn(join(userInfo().homedir, 'Library'), userData)) {
  refuseToStart('HIGGSFLOW_UNSEEN needs HIGGSFLOW_USER_DATA, a folder outside of ~/Library, so that a test never opens the data of the user')
}
app.setPath('userData', userData)

/** Where the user finds the files of the Projects. */
const usersFiles = join(homedir(), 'HiggsFlow')
const filesFolder = resolve(process.env.HIGGSFLOW_FILES || usersFiles)
if (unseen && isIn(usersFiles, filesFolder)) {
  refuseToStart('HIGGSFLOW_UNSEEN needs HIGGSFLOW_FILES, another folder than ~/HiggsFlow, so that a test never writes to the files of the user')
}

/** Our stand-ins say in their first lines what they are. Any other program of that name could be the real one. */
const isStandIn = (program: string) => readFileSync(program, 'latin1').slice(0, 200).includes("HiggsFlow's stand-in")
/** One that is missing cannot do harm either: a user may not have it. */
const holdsOnlyStandIns = (folder: string): boolean => ['higgsfield', ...CHAT_PROGRAMS, 'Blender.app/Contents/MacOS/Blender']
  .map((name) => join(folder, name)).every((program) => !existsSync(program) || isStandIn(program))
/** The only folder in which a test lets the app look for programs. */
const standIns = process.env.HIGGSFLOW_PROGRAMS
if (unseen && !(standIns && holdsOnlyStandIns(standIns))) {
  refuseToStart("HIGGSFLOW_UNSEEN needs HIGGSFLOW_PROGRAMS, a folder without Higgsfield's real CLI, the real Claude Code, the real Codex and the real Blender, so that a test never spends the Credits of the user, uses their plan or opens a window")
}

allowMediaProtocol()

/** Shows the open window to a user who started the app a second time, opened a file with it or clicked on a notification. */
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

/** Opens one of the places in the window that the Mac leads to, from its menu or a notification. `id` says which one, if there are several. */
function showPlace(channel: typeof HIGGSFIELD_SET_UP | typeof UPDATES_SHOW | typeof APPROVALS_SHOW, id?: string): void {
  bringForward()
  const { webContents } = BrowserWindow.getAllWindows()[0]!
  const show = () => webContents.send(channel, id)
  // A window that was only made now hears nothing before.
  if (webContents.isLoading()) webContents.once('did-finish-load', show)
  else show()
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

/** Begins to open the data. It needs no window, and Electron takes about as long to get ready: what is there early is shown early. */
function beginOpening() {
  const programs = findPrograms(join(app.getPath('userData'), 'programs.json'), standIns ? onlyIn(resolve(standIns)) : placesOnMac())
  const higgsfield = higgsfieldCli(programs)
  const folder = join(app.getPath('userData'), 'data')
  const data = openData(folder, {
    models: { list: higgsfield.listModels, get: higgsfield.getModel },
    voices: higgsfield.listVoices,
    generator: {
      price: higgsfield.price, creditsLeft: higgsfield.creditsLeft, workspace: higgsfield.workspace, upload: higgsfield.upload,
      addressOf: higgsfield.addressOf, send: higgsfield.send, follow: higgsfield.follow, recent: higgsfield.recent,
    },
    // That of Chromium, which knows the proxy and the certificates of the Mac. It is not there before the app is ready.
    fetch: async (address, init) => {
      await app.whenReady()
      return net.fetch(address, init)
    },
    pictures: windowPictures,
    filesFolder,
    moveToTrash: unseen ? moveToFolder(join(app.getPath('userData'), 'Trash')) : (path) => shell.trashItem(path),
  })
  return { programs, higgsfield, folder, data }
}

function start({ programs, higgsfield, folder, data }: ReturnType<typeof beginOpening>, showErrorNotes: () => void): void {
  if (unseen) answerForTheWeb(join(standIns!, 'files'))
  setMenu([
    { label: 'Version and updates…', click: () => showPlace(UPDATES_SHOW) },
    { label: 'Set up Higgsfield…', click: () => showPlace(HIGGSFIELD_SET_UP) },
    { label: 'Show error notes in Finder', click: showErrorNotes },
  ])
  const chosenFiles = new Set<string>()
  connectWindow(data.opened, chosenFiles)
  connectFileDialogs(chosenFiles, unseen)
  connectOpenedFiles(chosenFiles)
  connectFinder(data.opened, unseen)
  connectPrograms(programs, unseen)
  connectBlender(data.opened, programs)
  connectHiggsfield(higgsfield, () => data.opened.then((core) => core.forgetPrices()))
  connectFirstStart()
  serveMedia(data.opened, connectPreviews(data.opened, join(app.getPath('userData'), 'previews')))
  const agents = connectAgents(data.opened, folder, unseen)
  const chat = openChat({ programs, folder: join(app.getPath('userData'), 'chat'), opened: data.opened, agents: agents.started, show: showInWindow })
  connectChat(chat, unseen)
  const approvals = connectApprovals(data.opened, (id) => showPlace(APPROVALS_SHOW, id), unseen)
  const updates = connectUpdates({ idle: data.idle, bringBack: bringForward, unseen })
  // The Agent in the chat must not go on without the app, and none may ask for anything once the data is closed. Before that, a
  // restart for an update waits for what began at the last moment.
  closeBeforeQuitting([chat, agents, approvals, updates, data])
  // Lets a test act as somebody other than the user of the window.
  if (unseen) Object.assign(globalThis, { higgsflowCore: data.opened })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  app.on('open-file', bringForward)
  app.on('second-instance', (_event, _args, _folder, opened) => {
    importOpened(filesOf(opened))
    bringForward()
  })
}

/** What a second copy sends to the open one: the Project files the user started it with. */
const filesOf = (sent: unknown): string[] => {
  const files = (sent as { files?: unknown } | null | undefined)?.files
  return Array.isArray(files) ? files.map(String) : []
}

/** Shows the user the copy that is open, gives it the files this one was started with, and ends. */
async function leaveToOpenCopy(): Promise<void> {
  // Chromium writes something at every start, but the folder of the open copy is in use.
  app.setPath('sessionData', join(app.getPath('temp'), 'higgsflow-second-copy'))
  // The Mac has named the files by then. Asked for its lock any earlier, Electron would swallow that message and never be ready.
  await app.whenReady()
  if (app.requestSingleInstanceLock({ files: takeOpened() })) {
    // It was given to this copy only because the other one cannot be reached.
    // Only the terminal shows this note: the file belongs to the other copy.
    noteError('HiggsFlow is open already')
    if (!unseen) dialog.showErrorBox('HiggsFlow is open already', 'Another copy of it is using your Projects. Go on there, or quit that copy first.')
  }
  app.quit()
}

// One copy per user data folder, whether it is the installed app or one started from its source.
if (!isOnlyCopy(userData)) void leaveToOpenCopy()
// Versions up to 0.2.0 have only this lock.
else if (!app.requestSingleInstanceLock()) app.quit()
else {
  const showErrorNotes = connectErrors(unseen)
  const begun = beginOpening()
  void app.whenReady().then(() => start(begun, showErrorNotes))
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
