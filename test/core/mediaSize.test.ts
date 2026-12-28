import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { measure } from '../../src/core/mediaSize'
import { isWholeVideo } from '../../src/core/wholeVideo'
import { emptyFolder } from './helper'

const media = (name: string) => join(import.meta.dirname, '..', 'media', name)

async function file(content: Uint8Array): Promise<string> {
  const path = join(await emptyFolder(), 'file')
  await writeFile(path, content)
  return path
}
const text = (words: string) => Buffer.from(words, 'latin1')
const hex = (digits: string) => Buffer.from(digits.replaceAll(' ', ''), 'hex')

it('says how large a picture is, whatever kind of file it is', async () => {
  expect(await measure(media('fox.png'))).toEqual({ width: 160, height: 100 })
  expect(await measure(await file(Buffer.concat([text('GIF89a'), hex('4001 f000 f7 00 00')])))).toEqual({ width: 320, height: 240 })
  expect(await measure(await file(Buffer.concat([text('BM'), Buffer.alloc(16), hex('40010000 10ffffff')])))).toEqual({ width: 320, height: 240 })
  const webp = (kind: string, rest: string) => file(Buffer.concat([text('RIFF\0\0\0\0WEBP'), text(kind), hex(rest)]))
  expect(await measure(await webp('VP8X', '0a000000 10000000 3f0100 ef0000'))).toEqual({ width: 320, height: 240 })
  expect(await measure(await webp('VP8 ', '00000000 000000 9d012a 4001 f000'))).toEqual({ width: 320, height: 240 })
  expect(await measure(await webp('VP8L', '00000000 2f 3fc13b00'))).toEqual({ width: 320, height: 240 })
  const avif = Buffer.concat([hex('00000018'), text('ftypavif'), Buffer.alloc(40), text('ispe'), hex('00000000 00000140 000000f0'), text('irot'), hex('01')])
  expect(await measure(await file(avif))).toEqual({ width: 240, height: 320 })
})

it('says how large a photo is when it is shown, also one whose camera was held upright', async () => {
  const size = hex('ffc0 0011 08 00f0 0140 03 012200 021101 031101')
  const between = hex('ffe0 0004 0000 ffc4 0004 0000')
  expect(await measure(await file(Buffer.concat([hex('ffd8'), between, size])))).toEqual({ width: 320, height: 240 })
  const exif = Buffer.concat([hex('ffe1 0022'), text('Exif\0\0II*\0'), hex('08000000 0100 1201 0300 01000000 06000000 00000000')])
  expect(await measure(await file(Buffer.concat([hex('ffd8'), exif, between, size])))).toEqual({ width: 240, height: 320 })
})

it('says how large a video is, and how many pictures it has in a second', async () => {
  expect(await measure(media('clip.mp4'))).toEqual({ width: 160, height: 90, fps: 25 })
  expect(await measure(media('unplayable.mov'))).toMatchObject({ width: 64, height: 36 })
  expect(await measure(media('streamed.webm'))).toMatchObject({ width: 32, height: 18 })
  // A phone that was held upright writes the video as it lay, and how to turn it.
  const turned = await readFile(media('clip.mp4'))
  const matrix = turned.indexOf('tkhd') + 4 + 84 - 44
  for (const [index, value] of [0, 0x10000, 0, -0x10000, 0].entries()) turned.writeInt32BE(value, matrix + index * 4)
  expect(await measure(await file(turned))).toEqual({ width: 90, height: 160, fps: 25 })
})

it('gives up on a file that is made of nothing but tiny parts, and does not read a long list to its end', async () => {
  const mp4 = (name: string, content: Uint8Array) => { const head = Buffer.alloc(8); head.writeUInt32BE(8 + content.length); head.write(name, 4); return Buffer.concat([head, content]) }
  const tiny = Buffer.alloc(4_000_000, hex('00000008 66726565'))
  const hostile = {
    mp4: Buffer.concat([mp4('ftyp', text('isom')), tiny]),
    'mp4 within its list': Buffer.concat([mp4('ftyp', text('isom')), mp4('moov', tiny)]),
    'mp4 in every track': Buffer.concat([mp4('ftyp', text('isom')), mp4('moov', Buffer.concat(Array(400).fill(mp4('trak', tiny.subarray(0, 8000)))))]),
    webm: Buffer.concat([hex('1a45dfa3 8b 4282 84 7765626d 000000 18538067 01ffffffffffffff'), Buffer.alloc(4_000_000, hex('ec80'))]),
    jpg: Buffer.concat([hex('ffd8'), Buffer.alloc(4_000_000, 0xff)]),
  }
  for (const [name, content] of Object.entries(hostile)) {
    const path = await file(content)
    const reads = vi.spyOn(Buffer, 'alloc')
    expect(await measure(path), name).toBeNull()
    // Every time something is read, room is made for it.
    expect(reads.mock.calls.length, name).toBeLessThan(25_000)
    expect(reads.mock.calls.reduce((sum, [bytes]) => sum + bytes, 0), name).toBeLessThan(2_000_000)
    reads.mockRestore()
  }
  // Whether it is whole cannot be told in time. Then the window says what is wrong with it.
  const long = Buffer.concat([mp4('ftyp', text('isom')), mp4('moov', text('list')), mp4('mdat', text('frames')), tiny])
  expect(await isWholeVideo(await file(long), 'mp4')).toBe(true)
  expect(await isWholeVideo(await file(hostile.mp4), 'mp4')).toBe(false)
})

it('says nothing about a file that does not say it, that is cut short or that is gone', async () => {
  expect(await measure(await file(text('<svg xmlns="http://www.w3.org/2000/svg"/>')))).toBeNull()
  expect(await measure(await file(hex('89504e470d0a1a0a')))).toBeNull()
  expect(await measure(await file(hex('ffd8 ffe0 0004 0000')))).toBeNull()
  expect(await measure('/nowhere.png')).toBeNull()
  expect(await measure(media('steps.m4a'))).toBeNull()
})
