/** As wide as a Node can get on a sharp screen: about 290 pixels, zoomed in all the way. */
const WIDEST = 1024

/**
 * A picture that looks the same on the Board as this one and takes a fraction of its time and memory. `null` if the file itself is best,
 * because it is no wider or because it moves.
 */
export async function smallPicture(address: string): Promise<Blob | null> {
  const file = await (await fetch(address)).blob()
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    if (width <= WIDEST || await moves(file)) return null
    const canvas = new OffscreenCanvas(WIDEST, Math.max(1, Math.round((height * WIDEST) / width)))
    // Holds the colours of every picture, also of those that go beyond the usual ones.
    const context = canvas.getContext('2d', { colorSpace: 'display-p3' })!
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function moves(file: Blob): Promise<boolean> {
  const decoder = new ImageDecoder({ data: file.stream(), type: file.type })
  try {
    await decoder.completed
    return decoder.tracks.selectedTrack?.animated ?? false
  } finally {
    decoder.close()
  }
}
