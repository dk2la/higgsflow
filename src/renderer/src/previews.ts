import { useEffect } from 'react'
import { create } from 'zustand'
import { freshUrl } from '../../shared/connection'
import { noteError } from '../../shared/errorNotes'
import { isPlaceholder, isSound, isVideo } from '../../shared/media'
import type { SoundShape } from '../../shared/sounds'
import type { Result } from '../../shared/types'
import { checkFiles, isMissing, useIsMissing } from './files'
import { stillOf3d } from './pictures3d'
import { shapeOf } from './sounds'
import { Turns } from './turns'
import { NotNow, stillOf, tryAgain } from './videos'

/** What stands for a Result until it is opened, such as the still picture of a video or the shape of a sound. */
interface Preview {
  content: Blob
  /** For an element that shows it. */
  url: string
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

/** By Result. `unreadable` when the window could make nothing of the file. */
const usePreviews = create<Record<string, Preview | 'unreadable' | undefined>>(() => ({}))
/** Which ones are not to be made again. A file the app can never show is only looked at again after a restart, or once it changed. */
const asked = new Set<string>()
/** What was asked for, and how its file was then. */
const seen = new Map<string, { result: Result; version: string }>()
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
/** Kept for a file that could not be opened, although nothing says that it is to blame. Such a try takes seconds. */
const NOT_OPENED = new Uint8Array()

async function load(result: Result): Promise<void> {
  const { id } = result
  const make = makerFor(result)
  if (!make || asked.has(id)) return
  asked.add(id)
  const kept = await window.higgsflow.readPreview(id).catch(() => null)
  if (kept) seen.set(id, { result, version: kept.version })
  if (kept?.content?.length) return show(result, new Blob([kept.content]))
  const failedBefore = Boolean(kept?.content)
  let content: Blob | null
  try {
    content = await tryAgain((tries) => turns.take(async () => {
      // Known by now, and trying to open it would keep the others waiting.
      if (isMissing(id)) throw new Error('A file is missing')
      return make(freshUrl(id))
    }, failedBefore || tries > 1), failedBefore ? 1 : undefined)
  } catch (error) {
    if (error instanceof NotNow) void window.higgsflow.keepPreview(id, NOT_OPENED)
    return notRead(id, error)
  }
  if (!content) return void usePreviews.setState({ [id]: 'unreadable' })
  await show(result, content)
  await window.higgsflow.keepPreview(id, new Uint8Array(await content.arrayBuffer()))
}

/** Makes the preview anew where the user changed the file in another program. What is there stays until then. */
export async function lookAtChangedFiles(): Promise<void> {
  for (const [id, { result, version }] of seen) {
    const now = await window.higgsflow.readPreview(id).catch(() => null)
    if (!now || now.version === version || seen.get(id)!.version !== version) continue
    seen.set(id, { result, version: now.version })
    asked.delete(id)
    void load(result)
  }
}

async function show(result: Result, content: Blob): Promise<void> {
  const sound = isSound(result) && (JSON.parse(await content.text()) as SoundShape)
  usePreviews.setState({ [result.id]: { content, url: URL.createObjectURL(content), ...(sound && { sound }) } })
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
