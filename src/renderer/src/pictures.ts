import { tell } from './core'

/**
 * Whether the window can draw the whole picture. The core looks only at how a file begins, and a damaged one would become
 * an Asset nobody can use. Shows it when not, like `tell`. The file is only read.
 */
export async function isWhole(file: File, at?: string): Promise<boolean> {
  try {
    // Unlike an `img` element, `createImageBitmap` also refuses a picture that is cut short. But it takes no SVG at all.
    if (await isDrawing(file)) await drawingLoads(file)
    else (await createImageBitmap(file)).close()
    return true
  } catch {
    tell([`“${file.name}” is damaged or not a picture this app can show, so it was not added.`], at)
    return false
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
