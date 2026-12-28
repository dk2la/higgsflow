import { open } from 'node:fs/promises'

/**
 * Reads the containers that videos come in: parts that say what they are and how long, and that can hold others. Whoever made a file can
 * write into it what they like, so only the beginnings of parts are read, and never more than some thousand times.
 */

/** Gives less at the end of the file. */
export type Read = (at: number, length: number) => Promise<Buffer>

/** Thrown when a file wants to be read more often than any that a program would write. */
export class TooManyParts extends Error {}
/** More than there are parts in a video of some hours. Reading so often takes less than a second. */
const MOST_READS = 20_000
/** The most that is read at once, in bytes. */
const LONGEST_READ = 1 << 16

/** Opens a file for as long as `work` reads it. */
export async function reading<Result>(path: string, work: (read: Read, size: number) => Promise<Result>): Promise<Result> {
  const file = await open(path)
  try {
    let reads = 0
    const read: Read = async (at, length) => {
      if (++reads > MOST_READS) throw new TooManyParts()
      const { buffer, bytesRead } = await file.read(Buffer.alloc(Math.min(length, LONGEST_READ)), 0, Math.min(length, LONGEST_READ), at)
      return buffer.subarray(0, bytesRead)
    }
    return await work(read, (await file.stat()).size)
  } finally {
    await file.close()
  }
}

/** Of MP4 the name of four letters, of Matroska the id as a hexadecimal number. */
export interface Part {
  name: string
  /** Where its content does. */
  begins: number
  /** Behind the end of the file if that was cut short. */
  end: number
}
/** Goes through the parts between two places. Ends where something else begins. */
export type PartsIn = (read: Read, begins: number, end: number) => AsyncGenerator<Part, void, void>

const goThrough = (partAt: (head: Buffer, at: number, end: number) => Part | null): PartsIn => async function* (read, begins, end) {
  for (let at = begins; at < end;) {
    const part = partAt(await read(at, 16), at, end)
    if (!part) return
    yield part
    at = part.end
  }
}

/** MP4 and what QuickTime writes. */
export const partsOfMp4 = goThrough((head, at, end) => {
  const name = head.toString('latin1', 4, 8)
  if (!/^[\w ©-]{4}$/.test(name)) return null
  const short = head.readUInt32BE(0)
  // 0 says that it is the last one, and 1 that its length did not fit in there.
  if (short === 0) return { name, begins: at + 8, end }
  if (short === 1) return { name, begins: at + 16, end: head.length < 16 ? Infinity : at + Math.max(16, Number(head.readBigUInt64BE(8))) }
  return short < 8 ? null : { name, begins: at + 8, end: at + short }
})

/** WebM and Matroska. The first bits of an id and of a length say how many bytes they have, and a length of nothing but ones is open. */
export const partsOfMatroska = goThrough((head, at, end) => {
  const ofId = bytesOf(head[0])
  const ofLength = bytesOf(head[ofId])
  if (!ofId || !ofLength) return null
  const begins = at + ofId + ofLength
  const name = head.toString('hex', 0, ofId)
  if (head.length < ofId + ofLength) return { name, begins, end: Infinity }
  const bits = head.subarray(ofId, ofId + ofLength)
  bits[0]! &= 0xff >> ofLength
  const isOpen = bits.every((byte, index) => byte === (index ? 0xff : 0xff >> ofLength))
  return { name, begins, end: isOpen ? end : begins + numberIn(bits) }
})

/** 0 for what begins no number. */
const bytesOf = (first: number | undefined): number => (first ? Math.clz32(first) - 23 : 0)
export const numberIn = (content: Uint8Array): number => content.reduce((sum, byte) => sum * 256 + byte, 0)

/** The first part that a path of names leads to. */
export async function findPart(partsIn: PartsIn, read: Read, inside: Pick<Part, 'begins' | 'end'>, ...path: string[]): Promise<Part | undefined> {
  const [name, ...rest] = path
  for await (const part of partsIn(read, inside.begins, inside.end)) {
    if (part.name === name) return rest.length ? findPart(partsIn, read, part, ...rest) : part
  }
  return undefined
}
