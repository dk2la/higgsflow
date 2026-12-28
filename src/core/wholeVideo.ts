import { open } from 'node:fs/promises'

/**
 * Whether all of a video file is there. Its parts say how long they are, so one that was cut short has a part that goes on after its
 * end, or lacks the list of its frames, without which nobody can play it. Only the beginnings of the parts are read, however large
 * the file is. This says nothing about whether this Mac can play it: only the window can tell.
 */
export async function isWholeVideo(path: string, extension: string): Promise<boolean> {
  const file = await open(path)
  try {
    const { size } = await file.stat()
    const read = async (at: number): Promise<Buffer> => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(16), 0, 16, at)
      return buffer.subarray(0, bytesRead)
    }
    return await (extension === 'mp4' || extension === 'mov' ? hasAllOfMp4(read, size) : hasAllOfMatroska(read, size))
  } finally {
    await file.close()
  }
}

type Read = (at: number) => Promise<Buffer>

/** MP4 and what QuickTime writes: parts with a length and a name of four letters. */
async function hasAllOfMp4(read: Read, size: number): Promise<boolean> {
  const names = new Set<string>()
  for (let at = 0; at < size;) {
    const head = await read(at)
    const name = head.toString('latin1', 4, 8)
    // Behind the last part a program may have left something of its own, such as zeros.
    if (!/^[\w ©-]{4}$/.test(name)) break
    const short = head.readUInt32BE(0)
    if (short === 1 && head.length < 16) return false
    // 0 says that it is the last one, and 1 that its length did not fit in there.
    const length = short === 0 ? size - at : short === 1 ? Number(head.readBigUInt64BE(8)) : short
    if (length < 8) break
    if (at + length > size) return false
    names.add(name)
    at += length
  }
  return names.has('moov') && names.has('mdat')
}

/** WebM and Matroska: a short part that says what it is, and one with everything else, which may leave its length open. */
async function hasAllOfMatroska(read: Read, size: number): Promise<boolean> {
  const kind = lengthIn(await read(0))
  if (!kind || kind.end >= size) return false
  const head = await read(kind.end)
  // Hardly any program puts something else in between, and then nothing says that it is cut.
  if (!head.toString('hex').startsWith('18538067')) return true
  const rest = lengthIn(head)
  return rest !== null && (rest.isOpen || kind.end + rest.end <= size)
}

/** How far a part goes from its beginning: after an id of four bytes comes a number whose first bits say how many bytes it has. */
function lengthIn(head: Buffer): { end: number; isOpen: boolean } | null {
  const first = head[4]
  if (!first) return null
  const bytes = Math.clz32(first) - 23
  if (head.length < 4 + bytes) return null
  let [length, isOpen] = [0, true]
  for (let index = 0; index < bytes; index++) {
    const own = index ? 0xff : 0xff >> bytes
    const value = head[4 + index]! & own
    isOpen &&= value === own
    length = length * 256 + value
  }
  return { end: 4 + bytes + length, isOpen }
}
