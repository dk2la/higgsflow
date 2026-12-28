import type { Kind } from '../../shared/types'
import { tell } from './core'
import { isWholeSound } from './sounds'
import { closeVideo, openVideo, playsToTheEnd } from './videos'

/** The files the user can add from this Mac, by kind: what they are called, and which ones the dialog of the Mac offers. */
export const OWN_FILES: Partial<Record<Kind, { called: string; accept: string }>> = {
  image: { called: 'picture', accept: 'image/*' },
  video: { called: 'video', accept: 'video/*' },
  audio: { called: 'sound', accept: 'audio/*' },
}

/** What a file from this Mac is, by its type. The core looks at the content, and refuses one that does not fit. */
export function kindOf({ type }: { type: string }): 'image' | 'video' | 'audio' {
  if (type.startsWith('video/')) return 'video'
  return type.startsWith('audio/') ? 'audio' : 'image'
}

const PROBLEM = {
  image: 'damaged or not a picture this app can show', video: 'damaged or not a video', audio: 'damaged or not a sound this app can play',
}

/**
 * Whether the window can show the whole file. The core looks only at how a file begins, and a damaged one would become an
 * Asset nobody can use. A video or sound of a kind this Mac cannot play is let through: Higgsfield and other programs may take it.
 * Shows it when not, like `tell`. The file is only read.
 */
export async function isWhole(file: File, at?: string): Promise<boolean> {
  try {
    if (kindOf(file) === 'video') await videoPlays(file)
    else if (kindOf(file) === 'audio') await soundPlays(file)
    // Unlike an `img` element, `createImageBitmap` also refuses a picture that is cut short. But it takes no SVG at all.
    else if (await isDrawing(file)) await drawingLoads(file)
    else (await createImageBitmap(file)).close()
    return true
  } catch {
    tell([`“${file.name}” is ${PROBLEM[kindOf(file)]}, so it was not added.`], at)
    return false
  }
}

async function soundPlays(file: File): Promise<void> {
  if (!await isWholeSound(file)) throw new Error('Damaged')
}

async function videoPlays(file: File): Promise<void> {
  const url = URL.createObjectURL(file)
  try {
    const video = await openVideo(url)
    if (video === 'unplayable') return
    if (video === 'damaged') throw new Error('Damaged')
    const isWhole = await playsToTheEnd(video)
    closeVideo(video)
    if (!isWhole) throw new Error('Cut short')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** An SVG begins with `<`, unlike a picture that only mentions one. */
const isDrawing = async (file: File): Promise<boolean> => /^\uFEFF?\s*</.test(await file.slice(0, 200).text())

function drawingLoads(file: File): Promise<void> {
  const url = URL.createObjectURL(new Blob([file], { type: 'image/svg+xml' }))
  const image = new Image()
  image.src = url
  return image.decode().finally(() => URL.revokeObjectURL(url))
}
