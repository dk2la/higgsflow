import { BrowserWindow, MessageChannelMain, type WebContents } from 'electron'
import { Refusal, type Pictures } from '../core'
import { PICTURES_DRAW, type DrawnPicture, type DrawnPictures, type PicturesToDraw } from '../shared/connection'
import { noteError } from '../shared/errorNotes'
import type { Frame } from '../shared/media'

/** A large 3D model takes seconds. A window that needs longer than this is stuck. */
const PATIENCE_MS = 60_000

/** Has the window draw what only it can show. It gets the id of a Result, never a path. */
export const windowPictures: Pictures = {
  ofVideo: (resultId, moments) => askWindow<Frame>({ resultId, moments }),
  of3d: (resultId, views, size) => askWindow<Uint8Array>({ resultId, views, size }),
}

async function askWindow<Picture extends DrawnPicture>(wanted: PicturesToDraw): Promise<Picture[]> {
  const page = BrowserWindow.getAllWindows()[0]?.webContents
  if (!page) throw new Refusal('Open the window of HiggsFlow and try again. It has to draw the picture.')
  const { port1: ours, port2: theirs } = new MessageChannelMain()
  const sleepAgain = keepAwake(page)
  const answer = await new Promise<DrawnPictures | null>((resolve) => {
    ours.once('message', ({ data }) => resolve(data as DrawnPictures))
    // Also when the window is closed or reloaded meanwhile.
    ours.once('close', () => resolve(null))
    setTimeout(resolve, PATIENCE_MS, null).unref()
    ours.start()
    page.postMessage(PICTURES_DRAW, wanted, [theirs])
  })
  sleepAgain()
  ours.close()
  if (!answer) {
    noteError('The window did not draw a picture')
    throw new Refusal('The window did not draw the picture. Try again.')
  }
  if (!answer.ok) throw new Refusal(answer.reason)
  return answer.pictures as Picture[]
}

/** How many pictures each window is drawing. Only for one that may sleep. */
const awake = new WeakMap<WebContents, number>()

/** A window that is covered or minimised opens no videos and draws little, until what this returns is called. An Agent asks while the user is elsewhere. */
function keepAwake(page: WebContents): () => void {
  const count = awake.get(page) ?? 0
  if (!count) {
    if (!page.getBackgroundThrottling()) return () => {}
    page.setBackgroundThrottling(false)
  }
  awake.set(page, count + 1)
  return () => {
    const left = awake.get(page)! - 1
    awake.set(page, left)
    if (!left && !page.isDestroyed()) page.setBackgroundThrottling(true)
  }
}
