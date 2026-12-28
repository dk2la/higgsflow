import { format3d } from '../../shared/media'
import { THINGS } from '../../shared/names'
import type { Kind, MediaKind } from '../../shared/types'
import { tell } from './core'
import { library } from './pictures3d'
import { isWholeSound } from './sounds'
import { closeMedia, openVideo, playsToTheEnd } from './videos'

/** The files the user can add from this Mac, by kind: what they are called, and which ones the dialog of the Mac offers. */
export const OWN_FILES: Partial<Record<Kind, { called: string; accept: string }>> = {
  image: { called: THINGS.image[0], accept: 'image/*' },
  video: { called: THINGS.video[0], accept: 'video/*' },
  audio: { called: THINGS.audio[0], accept: 'audio/*' },
  '3d': { called: THINGS['3d'][0], accept: '.glb,.gltf,.obj,.stl,.ply,.fbx,.usdz' },
}

/** What a file from this Mac is, by its type. The core looks at the content, and refuses one that does not fit. */
export function kindOf({ type }: { type: string }): MediaKind {
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  // The Mac has no type for most 3D files, and while one is dragged its name is not told.
  return type.startsWith('image/') ? 'image' : '3d'
}

const PROBLEM: Record<MediaKind, string> = {
  image: 'damaged or not a picture this app can show', video: 'damaged or not a video', audio: 'damaged or not a sound this app can play',
  '3d': 'damaged or not a 3D model this app knows',
}

/**
 * Whether the window can show the whole file. The core looks only at how a file begins, and a damaged one would become an
 * Asset nobody can use. One that is fine but that the app cannot show is let through: Higgsfield and other programs may take it.
 * Shows it when not, like `tell`. The file is only read.
 */
export async function isWhole(file: File, at?: string): Promise<boolean> {
  const kind = kindOf(file)
  try {
    if (kind === '3d') await modelOpens(file)
    else if (kind === 'video') await videoPlays(file)
    else if (kind === 'audio') await soundPlays(file)
    // Unlike an `img` element, `createImageBitmap` also refuses a picture that is cut short. But it takes no SVG at all.
    else if (await isDrawing(file)) await drawingLoads(file)
    else (await createImageBitmap(file)).close()
    return true
  } catch {
    tell([`“${file.name}” is ${PROBLEM[kind]}, so it was not added.`], at)
    return false
  }
}

async function modelOpens(file: File): Promise<void> {
  const format = format3d({ kind: '3d', file: file.name })
  if (!format) return
  const url = URL.createObjectURL(file)
  try {
    await (await library()).tryModel({ format, url, partUrl: () => null })
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function soundPlays(file: File): Promise<void> {
  if (!await isWholeSound(file)) throw new Error('Damaged')
}

async function videoPlays(file: File): Promise<void> {
  const url = URL.createObjectURL(file)
  try {
    const video = await openVideo(url).catch(() => 'unplayable' as const)
    if (video === 'unplayable') return
    if (video === 'damaged') throw new Error('Damaged')
    const isWhole = await playsToTheEnd(video)
    closeMedia(video)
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
