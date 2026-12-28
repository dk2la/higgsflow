import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { WebContentsView } from 'electron'
import { Refusal } from '../core'
import { noteError } from '../shared/errorNotes'
import type { Looks, Seen, SeenInPage } from '../shared/looks'

/** In milliseconds, from the moment it is asked for. The programs of the Agents expect an answer to begin within a minute. */
const PATIENCE = 45_000

/**
 * Lets an Agent see the files of Results as the user does, until the signal is aborted. That happens in a page of its own, which
 * needs no window: the user's may be closed, covered or minimised, and a large 3D model or a long video does not make it slow.
 */
export const looksUntil = (signal: AbortSignal): Looks => ({
  picture: (...asked) => look('picture', asked, signal),
  video: (...asked) => look('video', asked, signal),
  model3d: (...asked) => look('model3d', asked, signal),
  sound: (...asked) => look('sound', asked, signal),
})

/** One at a time for all Agents together, because each takes a process and may use much of the memory. */
let last: Promise<unknown> = Promise.resolve()

function look<What extends keyof Looks>(what: What, asked: Parameters<Looks[What]>, signal: AbortSignal): Promise<Seen<What>> {
  const enough = AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)])
  let hasBegun = false
  const late = () => new Refusal(hasBegun
    ? 'It took too long to look at this Result. Try again, and tell the user if it keeps happening.'
    : 'HiggsFlow looks at one Result at a time, and did not get to this one. Ask for it again, with fewer at once.')
  const seen = last.then(() => {
    if (enough.aborted) throw late()
    hasBegun = true
    return lookInPage(what, asked, enough)
  })
  last = seen.catch(() => {})
  return new Promise((resolve, reject) => {
    // Also while it still waits for its turn.
    enough.addEventListener('abort', () => reject(late()), { once: true })
    seen.then(resolve, reject)
  })
}

async function lookInPage<What extends keyof Looks>(what: What, asked: Parameters<Looks[What]>, enough: AbortSignal): Promise<Seen<What>> {
  // Without `offscreen` the page would count as hidden, and play and draw nothing. The view has to be held as long as it is needed:
  // once nothing knows it any more, Electron closes its page in the middle of the work.
  const view = new WebContentsView({ webPreferences: { offscreen: true, sandbox: true } })
  const close = () => { if (!view.webContents.isDestroyed()) view.webContents.close() }
  enough.addEventListener('abort', close, { once: true })
  try {
    const gone = new Promise<never>((_, reject) => {
      view.webContents.once('render-process-gone', () => {
        reject(new Refusal('This Result is too large for HiggsFlow to look at, or its file is damaged. The user can try to open it.'))
      })
    })
    const work = lookIn(view, what, asked).catch(async (error: unknown) => {
      // The work fails a moment before the page is said to be gone.
      await wait(1000, null, { signal: enough })
      throw error
    })
    const answer = await Promise.race([gone, work])
    if (!answer.ok) {
      // The page itself has no way to write it down.
      if (answer.notNow) noteError('The file of a Result could not be read for an Agent', null, answer.notNow)
      throw new Refusal(answer.reason)
    }
    return answer.seen
  } finally {
    enough.removeEventListener('abort', close)
    close()
  }
}

async function lookIn<What extends keyof Looks>({ webContents: page }: WebContentsView, what: What, asked: Parameters<Looks[What]>): Promise<SeenInPage<What>> {
  const devServer = process.env.ELECTRON_RENDERER_URL
  if (devServer) await page.loadURL(`${devServer}/looks.html`)
  else await page.loadFile(join(import.meta.dirname, '../renderer/looks.html'))
  return page.executeJavaScript(`look(${JSON.stringify(what)}, ${JSON.stringify(asked)})`) as Promise<SeenInPage<What>>
}
