import { useEffect } from 'react'
import { create } from 'zustand'
import { mediaUrl } from '../../shared/connection'
import { isPlaceholder, isSound, isVideo } from '../../shared/media'
import type { SoundShape } from '../../shared/sounds'
import type { Result } from '../../shared/types'
import { checkFiles, isMissing, useIsMissing } from './files'
import { stillOf3d } from './pictures3d'
import { shapeOf } from './sounds'
import { stillOf } from './videos'

/** What stands for a Result until it is opened, such as the still picture of a video or the shape of a sound. */
interface Preview {
  content: Blob
  /** For an element that shows it. */
  url: string
  sound?: SoundShape
}

/** How the preview of a Result is made from its file, given the address of that. `null` for one that needs none: it is shown as it is. */
function makerFor(result: Result): ((url: string) => Promise<Blob | null>) | null {
  if (isVideo(result)) return stillOf
  if (isSound(result)) return shapeOf
  return result.kind === '3d' && !isPlaceholder(result) ? () => stillOf3d(result) : null
}

/** By Result. `unreadable` when the window can make nothing of the file. Asked for again after a restart. */
const usePreviews = create<Record<string, Preview | 'unreadable' | undefined>>(() => ({}))
const asked = new Set<string>()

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
let making: Promise<unknown> = Promise.resolve()

async function load(result: Result): Promise<void> {
  const { id } = result
  const make = makerFor(result)
  if (!make || asked.has(id)) return
  asked.add(id)
  const kept = await window.higgsflow.readPreview(id).catch(() => null)
  if (kept) return show(result, new Blob([kept]))
  const made = making.then(() => make(mediaUrl(id))).catch(() => null)
  making = made
  const content = await made
  if (!content) return void (await notRead(id))
  await show(result, content)
  await window.higgsflow.keepPreview(id, new Uint8Array(await content.arrayBuffer()))
}

async function show(result: Result, content: Blob): Promise<void> {
  const sound = isSound(result) && (JSON.parse(await content.text()) as SoundShape)
  usePreviews.setState({ [result.id]: { content, url: URL.createObjectURL(content), ...(sound && { sound }) } })
}

/** For when the file of a Result could not be shown: it is missing, or of a kind the app cannot show. */
export async function notRead(id: string): Promise<void> {
  await checkFiles()
  // It may come back, and is then looked at again.
  if (isMissing(id)) asked.delete(id)
  usePreviews.setState({ [id]: isMissing(id) ? undefined : 'unreadable' })
}
