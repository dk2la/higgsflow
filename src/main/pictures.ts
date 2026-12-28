import { BrowserWindow, MessageChannelMain } from 'electron'
import { Refusal, type Pictures } from '../core'
import { PICTURES_DRAW, type DrawnPictures, type PicturesToDraw } from '../shared/connection'

/** A large model takes seconds. A window that needs longer than this is stuck. */
const PATIENCE_MS = 60_000

/** Has the window draw what only it can show. It gets the id of a Result, never a path. */
export const windowPictures: Pictures = {
  of3d: (resultId, views, size) => askWindow({ resultId, views, size }),
}

async function askWindow(wanted: PicturesToDraw): Promise<Uint8Array[]> {
  const [window] = BrowserWindow.getAllWindows()
  if (!window) throw new Refusal('Open the window of HiggsFlow and try again. It has to draw the picture.')
  const { port1: ours, port2: theirs } = new MessageChannelMain()
  const answer = await new Promise<DrawnPictures | null>((resolve) => {
    ours.once('message', ({ data }) => resolve(data as DrawnPictures))
    // Also when the window is closed or reloaded meanwhile.
    ours.once('close', () => resolve(null))
    setTimeout(resolve, PATIENCE_MS, null).unref()
    ours.start()
    window.webContents.postMessage(PICTURES_DRAW, wanted, [theirs])
  })
  ours.close()
  if (!answer) throw new Refusal('The window did not draw the picture. Try again.')
  if (!answer.ok) throw new Refusal(answer.reason)
  return answer.pictures
}
