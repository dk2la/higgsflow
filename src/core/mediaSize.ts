import type { Measured } from '../shared/resultRuns'
import { findPart, numberIn, partsOfMatroska, partsOfMp4, reading, type Part, type Read } from './containers'

/**
 * How large a picture or video is when it is shown, and how many pictures a video has in a second, as its file says. Only what is needed
 * is read, however large the file is. `null` for a file that does not say, such as a drawing made of lines, and for one that cannot be read.
 */
export async function measure(path: string): Promise<Measured | null> {
  try {
    const size = await reading(path, sizeIn)
    return size && size.width > 0 && size.height > 0 ? size : null
  } catch {
    // Also when it ends where something should be, or is made of nothing but tiny parts.
    return null
  }
}

type Found = Measured | null | Promise<Measured | null>

/** What each kind of file begins with. */
const READERS: [begins: RegExp, size: (start: Buffer, read: Read, size: number) => Found][] = [
  [/^\x89PNG\r\n/, (start) => ({ width: start.readUInt32BE(16), height: start.readUInt32BE(20) })],
  [/^\xff\xd8\xff/, (_start, read) => sizeOfJpeg(read)],
  [/^GIF8/, (start) => ({ width: start.readUInt16LE(6), height: start.readUInt16LE(8) })],
  // One whose rows come from the top has a height below zero.
  [/^BM/, (start) => ({ width: Math.abs(start.readInt32LE(18)), height: Math.abs(start.readInt32LE(22)) })],
  [/^RIFF[^]{4}WEBP/, sizeOfWebp],
  [/^[^]{4}ftypavi[fs]/, async (_start, read) => sizeOfAvif(await read(0, 1 << 16))],
  [/^[^]{4}(ftyp|moov|mdat|wide|free|skip)/, (_start, read, size) => sizeOfMp4(read, size)],
  [/^[^]E\xdf\xa3/, (_start, read, size) => sizeOfMatroska(read, size)],
]

async function sizeIn(read: Read, size: number): Promise<Measured | null> {
  const start = await read(0, 64)
  const text = start.toString('latin1')
  return READERS.find(([begins]) => begins.test(text))?.[1](start, read, size) ?? null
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

async function sizeOfMp4(read: Read, end: number): Promise<Measured | null> {
  const list = await findPart(partsOfMp4, read, { begins: 0, end }, 'moov')
  if (list) for await (const track of partsOfMp4(read, list.begins, list.end)) {
    const size = track.name === 'trak' ? await sizeOfTrack(read, track) : null
    if (size) return size
  }
  return null
}

/** `null` for a sound, which has no size. */
async function sizeOfTrack(read: Read, track: Part): Promise<Measured | null> {
  /** Where it begins, as much as is needed of it. */
  const startOf = async (...path: string[]) => {
    const part = await findPart(partsOfMp4, read, track, ...path)
    return part && read(part.begins, Math.min(part.end - part.begins, 128))
  }
  const about = await startOf('tkhd')
  if (!about || about.length < 44) return null
  // Both end with how the picture is to be turned, in nine numbers, and with its size.
  const end = about.length
  const size = { width: Math.round(about.readUInt32BE(end - 8) / 65536), height: Math.round(about.readUInt32BE(end - 4) / 65536) }
  if (!size.width || !size.height) return null
  const isTurned = Math.abs(about.readInt32BE(end - 40)) > Math.abs(about.readInt32BE(end - 44))
  const time = await startOf('mdia', 'mdhd')
  const frames = (await startOf('mdia', 'minf', 'stbl', 'stsz'))?.readUInt32BE(8)
  const isLong = time?.[0] === 1
  const [perSecond, length] = !time ? [0, 0] : isLong ? [time.readUInt32BE(20), Number(time.readBigUInt64BE(24))] : [time.readUInt32BE(12), time.readUInt32BE(16)]
  const measured = { ...size, ...(frames && length ? { fps: (frames * perSecond) / length } : {}) }
  return isTurned ? turned(measured) : measured
}

const [SEGMENT, TRACKS, TRACK, VIDEO, WIDTH, HEIGHT, FRAME_NANOSECONDS] = ['18538067', '1654ae6b', 'ae', 'e0', 'b0', 'ba', '23e383'] as const

/** What the tracks are comes before what is in them. */
async function sizeOfMatroska(read: Read, end: number): Promise<Measured | null> {
  const tracks = await findPart(partsOfMatroska, read, { begins: 0, end }, SEGMENT, TRACKS)
  if (tracks) for await (const track of partsOfMatroska(read, tracks.begins, tracks.end)) {
    if (track.name !== TRACK) continue
    const number = async (...path: string[]) => {
      const part = await findPart(partsOfMatroska, read, track, ...path)
      return part ? numberIn(await read(part.begins, Math.min(part.end - part.begins, 8))) : 0
    }
    const [width, height, nanoseconds] = [await number(VIDEO, WIDTH), await number(VIDEO, HEIGHT), await number(FRAME_NANOSECONDS)]
    if (width && height) return { width, height, ...(nanoseconds && { fps: 1e9 / nanoseconds }) }
  }
  return null
}
