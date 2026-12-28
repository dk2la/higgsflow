import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { measure } from '../../src/core/mediaSize'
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

it('says nothing about a file that does not say it, that is cut short or that is gone', async () => {
  expect(await measure(await file(text('<svg xmlns="http://www.w3.org/2000/svg"/>')))).toBeNull()
  expect(await measure(await file(hex('89504e470d0a1a0a')))).toBeNull()
  expect(await measure(await file(hex('ffd8 ffe0 0004 0000')))).toBeNull()
  expect(await measure('/nowhere.png')).toBeNull()
  expect(await measure(media('steps.m4a'))).toBeNull()
})
