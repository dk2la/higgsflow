import { open } from 'node:fs/promises'
import type { Measured } from '../shared/resultRuns'

/**
 * How large a picture or video is when it is shown, and how many pictures a video has in a second, as its file says. Only what is needed
 * is read, however large the file is. `null` for a file that does not say, such as a drawing made of lines, and for one that cannot be read.
 */
export async function measure(path: string): Promise<Measured | null> {
  try {
    const file = await open(path)
    try {
      const size = await sizeIn(async (at, length) => {
        const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at)
        return buffer.subarray(0, bytesRead)
      })
      return size && size.width > 0 && size.height > 0 ? size : null
    } finally {
      await file.close()
    }
  } catch {
    // Also when it ends where something should be.
    return null
  }
}

/** Gives less at the end of the file. */
type Read = (at: number, length: number) => Promise<Buffer>
type Found = Measured | null | Promise<Measured | null>

/** What each kind of file begins with. */
const READERS: [begins: RegExp, size: (start: Buffer, read: Read) => Found][] = [
  [/^\x89PNG\r\n/, (start) => ({ width: start.readUInt32BE(16), height: start.readUInt32BE(20) })],
  [/^\xff\xd8\xff/, (_start, read) => sizeOfJpeg(read)],
  [/^GIF8/, (start) => ({ width: start.readUInt16LE(6), height: start.readUInt16LE(8) })],
  // One whose rows come from the top has a height below zero.
  [/^BM/, (start) => ({ width: Math.abs(start.readInt32LE(18)), height: Math.abs(start.readInt32LE(22)) })],
  [/^RIFF[^]{4}WEBP/, sizeOfWebp],
  [/^[^]{4}ftypavi[fs]/, async (_start, read) => sizeOfAvif(await read(0, 1 << 16))],
  [/^[^]{4}(ftyp|moov|mdat|wide|free|skip)/, (_start, read) => sizeOfMp4(read)],
  [/^\x1a\x45\xdf\xa3/, (_start, read) => sizeOfMatroska(read)],
]

async function sizeIn(read: Read): Promise<Measured | null> {
  const start = await read(0, 64)
  const text = start.toString('latin1')
  return READERS.find(([begins]) => begins.test(text))?.[1](start, read) ?? null
}

const turned = <Size extends Measured>(size: Size): Size => ({ ...size, width: size.height, height: size.width })

/** A chain of parts, each with a mark, and its length. A camera that was held upright says so in one of the first. */
async function sizeOfJpeg(read: Read): Promise<Measured | null> {
  let isTurned = false
  for (let at = 2; ;) {
    const head = await read(at, 9)
    const mark = head.readUInt16BE(0)
    // There may be bytes between two of them that only fill up.
    if (mark === 0xffff) { at++; continue }
    if (mark >>> 8 !== 0xff) return null
    const length = head.readUInt16BE(2)
    if (mark === 0xffe1) isTurned ||= isOnItsSide(await read(at + 4, length - 2))
    // All that say how large it is, and not the three between them that say something else.
    if (mark >= 0xffc0 && mark <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(mark)) {
      const size = { height: head.readUInt16BE(5), width: head.readUInt16BE(7) }
      return isTurned ? turned(size) : size
    }
    at += 2 + length
  }
}

/** Whether Exif says that the picture has to be turned by a quarter to be shown. */
function isOnItsSide(exif: Buffer): boolean {
  if (exif.toString('latin1', 0, 6) !== 'Exif\0\0') return false
  const tiff = exif.subarray(6)
  const isLittle = tiff.toString('latin1', 0, 2) === 'II'
  const short = (at: number) => (at + 2 > tiff.length ? 0 : isLittle ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
  const first = isLittle ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)
  for (let field = 0; field < short(first); field++) {
    const at = first + 2 + field * 12
    if (short(at) === 0x0112) return short(at + 8) >= 5
  }
  return false
}

function sizeOfWebp(start: Buffer): Measured | null {
  const kind = start.toString('latin1', 12, 16)
  if (kind === 'VP8X') return { width: 1 + start.readUIntLE(24, 3), height: 1 + start.readUIntLE(27, 3) }
  if (kind === 'VP8 ') return { width: start.readUInt16LE(26) & 0x3fff, height: start.readUInt16LE(28) & 0x3fff }
  if (kind !== 'VP8L') return null
  const bits = start.readUInt32LE(21)
  return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
}

/** It lists the pictures it holds: the one to show, perhaps in tiles, and small ones. */
function sizeOfAvif(start: Buffer): Measured | null {
  let largest: Measured | null = null
  for (let at = start.indexOf('ispe'); at >= 0 && at + 16 <= start.length; at = start.indexOf('ispe', at + 4)) {
    const size = { width: start.readUInt32BE(at + 8), height: start.readUInt32BE(at + 12) }
    if (!largest || size.width * size.height > largest.width * largest.height) largest = size
  }
  const turn = start.indexOf('irot')
  return largest && turn >= 0 && start[turn + 4]! & 1 ? turned(largest) : largest
}

/** More than the list of all frames of a film takes. */
const MOST_OF_A_LIST = 256 * 1024 * 1024

/** Parts with a length and a name of four letters, which can hold others. */
async function sizeOfMp4(read: Read): Promise<Measured | null> {
  for (let at = 0; ;) {
    const head = await read(at, 16)
    const short = head.readUInt32BE(0)
    const length = short === 1 ? Number(head.readBigUInt64BE(8)) : short
    if (head.toString('latin1', 4, 8) === 'moov') {
      const list = await read(at, Math.min(length || MOST_OF_A_LIST, MOST_OF_A_LIST))
      return partsIn(list.subarray(short === 1 ? 16 : 8)).flatMap(({ name, content }) => (name === 'trak' ? sizeOfTrack(content) ?? [] : []))[0] ?? null
    }
    if (length < 8) return null
    at += length
  }
}

function partsIn(content: Buffer): { name: string; content: Buffer }[] {
  const parts: { name: string; content: Buffer }[] = []
  for (let at = 0; at + 8 <= content.length;) {
    const length = content.readUInt32BE(at)
    if (length < 8) break
    parts.push({ name: content.toString('latin1', at + 4, at + 8), content: content.subarray(at + 8, at + length) })
    at += length
  }
  return parts
}

const partCalled = (content: Buffer | undefined, ...path: string[]): Buffer | undefined =>
  path.reduce((inside, name) => inside && partsIn(inside).find((part) => part.name === name)?.content, content)

/** `null` for a sound, which has no size. */
function sizeOfTrack(track: Buffer): Measured | null {
  const about = partCalled(track, 'tkhd')
  if (!about || about.length < 44) return null
  // Both end with how the picture is to be turned, in nine numbers, and with its size.
  const end = about.length
  const size = { width: Math.round(about.readUInt32BE(end - 8) / 65536), height: Math.round(about.readUInt32BE(end - 4) / 65536) }
  if (!size.width || !size.height) return null
  const isTurned = Math.abs(about.readInt32BE(end - 40)) > Math.abs(about.readInt32BE(end - 44))
  const time = partCalled(track, 'mdia', 'mdhd')
  const frames = partCalled(track, 'mdia', 'minf', 'stbl', 'stsz')?.readUInt32BE(8)
  const isLong = time?.[0] === 1
  const [perSecond, length] = !time ? [0, 0] : isLong ? [time.readUInt32BE(20), Number(time.readBigUInt64BE(24))] : [time.readUInt32BE(12), time.readUInt32BE(16)]
  const measured = { ...size, ...(frames && length ? { fps: (frames * perSecond) / length } : {}) }
  return isTurned ? turned(measured) : measured
}

const SEGMENT = 0x18538067
const TRACKS = 0x1654ae6b
const TRACK = 0xae
const VIDEO = 0xe0
const [WIDTH, HEIGHT, FRAME_NANOSECONDS] = [0xb0, 0xba, 0x23e383]

/** WebM and Matroska: parts with a number that says what they are, and a length, which can hold others. */
async function sizeOfMatroska(read: Read): Promise<Measured | null> {
  const next = async (at: number) => partAt(await read(at, 12), at)
  const segment = await next((await next(0)).end)
  if (segment.id !== SEGMENT) return null
  // What the tracks are comes before what is in them.
  for (let part = await next(segment.begins); ; part = await next(part.end)) {
    if (part.id === TRACKS) return sizeOfTracks(await read(part.begins, part.end - part.begins))
  }
}

function sizeOfTracks(tracks: Buffer): Measured | null {
  for (const track of inside(tracks, TRACK)) {
    const [video] = inside(track, VIDEO)
    if (!video) continue
    const [width, height, nanoseconds] = [inside(video, WIDTH), inside(video, HEIGHT), inside(track, FRAME_NANOSECONDS)].map(([number]) => numberIn(number))
    if (width && height) return { width, height, ...(nanoseconds && { fps: 1e9 / nanoseconds }) }
  }
  return null
}

const numberIn = (content: Buffer | undefined): number => [...(content ?? [])].reduce((sum, byte) => sum * 256 + byte, 0)

/** What the parts of this kind hold. */
function inside(content: Buffer, id: number): Buffer[] {
  const found: Buffer[] = []
  for (let at = 0; at < content.length;) {
    const part = partAt(content.subarray(at, at + 12), at)
    if (part.id === id) found.push(content.subarray(part.begins, part.end))
    at = part.end
  }
  return found
}

/** What begins there, and where its content does and ends. The first bits of both numbers say how many bytes they have. */
function partAt(head: Buffer, at: number): { id: number; begins: number; end: number } {
  const bytesOf = (first: number) => Math.clz32(first) - 23
  const ofId = bytesOf(head.readUInt8(0))
  const first = head.readUInt8(ofId)
  const ofLength = bytesOf(first)
  if (head.length < ofId + ofLength) throw new Error('The file ends here')
  const length = numberIn(Buffer.from([first & (0xff >> ofLength), ...head.subarray(ofId + 1, ofId + ofLength)]))
  const begins = at + ofId + ofLength
  return { id: head.readUIntBE(0, ofId), begins, end: begins + length }
}
