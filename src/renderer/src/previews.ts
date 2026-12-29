import { useEffect } from 'react'
import { create } from 'zustand'
import { freshUrl, previewInUrl, previewUrl, versionUrl, type KeptPreview } from '../../shared/connection'
import { noteError } from '../../shared/errorNotes'
import { isPlaceholder, isSound, isVideo, mediaType } from '../../shared/media'
import type { SoundShape } from '../../shared/sounds'
import type { Result } from '../../shared/types'
import { checkFiles, isMissing, useIsMissing } from './files'
import { stillOf3d } from './pictures3d'
import { smallPicture } from './smallPicture'
import { shapeOf } from './sounds'
import { Turns } from './turns'
import { NotNow, stillOf, tryAgain } from './videos'

/** What stands for a Result until it is opened, such as the still picture of a video or the shape of a sound. */
interface Preview {
  /** For an element that shows it. */
  url: string
  /** The address of the file itself, as it was when this was made. */
  file: string
  sound?: SoundShape
}

/**
 * How the preview of a Result is made from its file, given the address of that. It is `null` if the app can never show this kind of
 * file, and rejects if anything else went wrong. No maker for a Result that needs no preview: it is shown as it is.
 */
function makerFor(result: Result): ((url: string) => Promise<Blob | null>) | null {
  if (isVideo(result)) return stillOf
  if (isSound(result)) return shapeOf
  return result.kind === '3d' && !isPlaceholder(result) ? () => stillOf3d(result) : null
}

/** Whether it is a picture that may be larger than a Board can show it. Drawings are sharp in any size, and a GIF mostly moves. */
export const mayBeLarge = ({ kind, file }: Result): boolean =>
  kind !== '3d' && file !== null && /^image\/(png|jpeg|webp|avif|bmp)$/.test(mediaType(file) ?? '')

/** By Result. `unreadable` when the window could make nothing of the file. */
const usePreviews = create<Record<string, Preview | 'unreadable' | undefined>>(() => ({}))
/** Which ones are not to be made again. A file the app can never show is only looked at again after a restart, or once it changed. */
const asked = new Set<string>()
/** What was asked for, and how its file was then. */
const seen = new Map<string, { result: Result; version: string }>()
/** The addresses of what was kept and is not there any more. */
const gone = new Set<string>()
/** How soon a Result that could not be shown is looked at again, if somebody wants to see it then. */
const REST_MS = 2000

/** `undefined` while it is being made, and for a Result that needs none. */
export function usePreview(result: Result): Preview | 'unreadable' | undefined {
  const missing = useIsMissing(result.id)
  useEffect(() => { if (!missing) void load(result) }, [result, missing])
  return usePreviews((all) => all[result.id])
}

/** The length of a sound in seconds, for one whose file does not say it. 0 until it is known. */
export function soundLength(id: string): number {
  const preview = usePreviews.getState()[id]
  return (typeof preview === 'object' && preview.sound?.length) || 0
}

/** Whether there is something to play, or it is not known yet that there is not. */
export function useCanPlay(result: Result): boolean {
  const missing = useIsMissing(result.id)
  return usePreview(result) !== 'unreadable' && (isVideo(result) || isSound(result)) && !missing
}

/** The same for a 3D model and turning it. */
export function useCanTurn(result: Result): boolean {
  const missing = useIsMissing(result.id)
  return usePreview(result) !== 'unreadable' && result.kind === '3d' && !isPlaceholder(result) && !missing
}

/** One at a time, so that a Board with many new videos stays usable. */
const turns = new Turns()
/** The questions of all that were not answered yet. */
const looking = new Set<Promise<KeptPreview | null>>()
/** What is `late` waits for everything else, also for what is only being looked for. */
async function takeTurn<Outcome>(work: () => Promise<Outcome>, late: boolean): Promise<Outcome> {
  if (late) await Promise.all(looking)
  return turns.take(work, late)
}
/** Kept for a file that could not be opened, although nothing says that it is to blame. Such a try takes seconds. */
const NOT_OPENED = new Uint8Array()
/** Kept for a picture that needs no smaller one. */
const AS_IT_IS = new Uint8Array()

async function load(result: Result): Promise<void> {
  const { id } = result
  const make = makerFor(result)
  const isLarge = mayBeLarge(result)
  if (!(make || isLarge) || asked.has(id)) return
  asked.add(id)
  const answer = window.higgsflow.lookForPreview(id).catch(() => null)
  looking.add(answer)
  const kept = await answer
  looking.delete(answer)
  if (kept) seen.set(id, { result, version: kept.version })
  // The shape of a sound may be gone by now. Then it is made like the first time.
  if (kept?.size && await show(result, previewUrl(id, kept.version)).then(() => true, () => false)) return
  if (!make) return showWhole(result, kept)
  const failedBefore = kept?.size === 0
  let content: Blob | null
  try {
    content = await tryAgain((tries) => takeTurn(async () => {
      // Known by now, and trying to open it would keep the others waiting.
      if (isMissing(id)) throw new Error('A file is missing')
      return make(freshUrl(id))
    }, failedBefore || tries > 1), failedBefore ? 1 : undefined)
  } catch (error) {
    if (error instanceof NotNow) void window.higgsflow.keepPreview(id, NOT_OPENED)
    return notRead(id, error)
  }
  if (!content) return void usePreviews.setState({ [id]: 'unreadable' })
  await show(result, URL.createObjectURL(content))
  await window.higgsflow.keepPreview(id, new Uint8Array(await content.arrayBuffer()))
}

/**
 * A picture is there at once, as its file is. If nothing was kept for it yet, a smaller one is made after everything else, which takes its
 * place now and at the next start: a Board with hundreds of large ones would take the window many seconds.
 */
async function showWhole(result: Result, kept: KeptPreview | null): Promise<void> {
  const { id } = result
  await show(result, fileUrl(id))
  // Without a file it is looked for again once it is back.
  if (!kept) asked.delete(id)
  if (kept?.size !== null) return
  try {
    const small = await takeTurn(() => smallPicture(freshUrl(id)), true)
    const isKept = await window.higgsflow.keepPreview(id, small ? new Uint8Array(await small.arrayBuffer()) : AS_IT_IS)
    // From its place if possible: the browser shows a picture at once if it was loaded before, and has to read one from its memory anew.
    if (small) await show(result, isKept ? previewUrl(id, kept.version) : URL.createObjectURL(small))
  } catch {
    // The picture itself says so if its file is missing or damaged.
  }
}

/** Makes the preview anew where the user changed the file in another program. What is there stays until then. */
export async function lookAtChangedFiles(): Promise<void> {
  for (const [id, { result, version }] of seen) {
    const now = await window.higgsflow.lookForPreview(id).catch(() => null)
    if (!now || now.version === version || seen.get(id)!.version !== version) continue
    seen.set(id, { result, version: now.version })
    asked.delete(id)
    void load(result)
  }
}

/** Another address for each version of the file, so that the browser loads each once. */
function fileUrl(id: string): string {
  const version = seen.get(id)?.version
  return version === undefined ? freshUrl(id) : versionUrl(id, version)
}

async function show(result: Result, url: string): Promise<void> {
  const sound = isSound(result) && ((await (await fetch(url)).json()) as SoundShape)
  usePreviews.setState({ [result.id]: { url, file: fileUrl(result.id), ...(sound && { sound }) } })
}

/** For when nothing came from this address. What is kept may be deleted at any time, and is then made again, once. */
export async function notLoaded(result: Result, address: string): Promise<void> {
  const { id } = result
  await checkFiles()
  const preview = usePreviews.getState()[id]
  if (isMissing(id) || typeof preview !== 'object' || preview.url !== address || !previewInUrl(address) || gone.has(address)) return
  gone.add(address)
  asked.delete(id)
  await load(result)
}

/**
 * For when the file of a Result could not be shown: it is missing, damaged, or fine and something else went wrong. It is looked at again,
 * or one bad moment would hide a good file until the app is started again.
 */
export async function notRead(id: string, error?: unknown): Promise<void> {
  await checkFiles()
  if (isMissing(id)) asked.delete(id)
  else {
    if (error instanceof NotNow) noteError('A video or sound could not be shown', error, { reason: error.reason })
    setTimeout(() => asked.delete(id), REST_MS)
  }
  usePreviews.setState({ [id]: isMissing(id) ? undefined : 'unreadable' })
}
