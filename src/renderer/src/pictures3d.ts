import { mediaUrl, resultInUrl, type DrawnPictures } from '../../shared/connection'
import { noteError } from '../../shared/errorNotes'
import type { SeenResult } from '../../shared/looks'
import { format3d } from '../../shared/media'
import { alike, nameAmongParts } from '../../shared/parts'
import type { Result } from '../../shared/types'
import { FIRST_VIEW, type PictureSize, type View3d } from '../../shared/view3d'
import type { Source3d } from './read3d'

/** The 3D library is larger than the rest of the app, and many Boards have no 3D model. */
export const library = () => import('./models3d')

/** Where a 3D Result is, or `null` if the window cannot show it. */
export function sourceOf(result: SeenResult): Source3d | null {
  const format = format3d(result)
  return format && { format, url: mediaUrl(result.id), partUrl: (name) => partUrl(result, name) }
}

/** Where a file is that the model asks for. Only the files of the same Result are found, whatever the address says. */
function partUrl({ id, file, parts }: SeenResult, address: string): string | null {
  if (!file || !parts.length) return null
  try {
    const asked = resultInUrl(new URL(address, mediaUrl(id, nameAmongParts(file))).href)
    if (asked?.id !== id || asked.name === undefined) return null
    const found = [file, ...parts].map(nameAmongParts).find((name) => alike(name) === alike(asked.name!))
    return found === undefined ? null : mediaUrl(id, found)
  } catch {
    return null
  }
}

/** The size of a still picture: enough for a Node, also zoomed in. */
const STILL = { width: 640, height: 360 }

/** What stands for a 3D model on its Node. `null` if the window cannot show it. */
export async function stillOf3d(result: Result): Promise<Blob | null> {
  const source = sourceOf(result)
  return source && (await (await library()).drawModel(source, [FIRST_VIEW], STILL, 'image/webp')).pictures[0]!
}

/** Draws a 3D Result from each of these sides. */
export async function drawViews(result: Result | undefined, views: View3d[], size: PictureSize): Promise<DrawnPictures> {
  const source = result && sourceOf(result)
  const notShown = { ok: false, reason: `HiggsFlow cannot show ${result ? `"${result.name}"` : 'this 3D model'}, so there is no picture of it.` } as const
  if (!source) return notShown
  try {
    const { pictures } = await (await library()).drawModel(source, views, size, 'image/png')
    return { ok: true, pictures: await Promise.all(pictures.map(async (picture) => new Uint8Array(await picture.arrayBuffer()))) }
  } catch (error) {
    noteError('A 3D model was not drawn', error)
    return notShown
  }
}
