import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { enterAt } from '../agents/helper'
import { cubeGlb } from '../media/models3d'
import { letVideosBeLate } from './late'
import { boardShown, newProfile, openApp } from './open'

/** An Agent looks at real videos, 3D models and sounds. What it gets of pictures is in `agentPictures.test.ts`. */
let app: ElectronApplication
let page: Page
let profile: string
let folder: string
let projectId: string
let agent: Awaited<ReturnType<typeof enterAt>>
let access: { address: string; secret: string }
const errors: string[] = []

/** Does an Action as the user. */
const act = (action: string, input: Record<string, unknown>) => app.evaluate(async (_electron, [name, given]) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.run({ kind: 'user' }, name, given)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.result as { id: string }
}, [action, input] as const)

/** Puts a file of the user's on a Node of its own. Gives the id of the Result. */
async function add(kind: 'video' | 'audio' | '3d', name: string, content?: Uint8Array): Promise<string> {
  const path = join(folder, name)
  await (content ? writeFile(path, content) : copyFile(join(import.meta.dirname, '..', 'media', name), path))
  const node = await act('add_node', { projectId, kind, x: 0, y: 0 })
  return (await act('add_file', { nodeId: node.id, path })).id
}

/** What a picture shows: its size, the number that a frame of `clip.mp4` has in it, and the colours in its middle and low down. */
const readPicture = (image: { data: string; mimeType: string }) => page.evaluate(async ({ data, mimeType }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: mimeType }))
  const { width, height } = bitmap
  const context = new OffscreenCanvas(width, height).getContext('2d')!
  context.drawImage(bitmap, 0, 0)
  const at = (x: number, y: number) => [...context.getImageData(Math.floor(x * width), Math.floor(y * height), 1, 1).data].slice(0, 3) as [number, number, number]
  const colour = (parts: [number, number, number]) => {
    const [most, least] = [Math.max(...parts), Math.min(...parts)]
    // Without a colour of its own, or light and shade on one.
    return most - least < 40 ? 'grey' : ['red', 'green', 'blue'].filter((_, index) => parts[index]! > (most + least) / 2).join(' and ')
  }
  const frame = Array.from({ length: 8 }, (_, bit) => (at((bit + 0.5) / 8, 0.22)[0] > 128 ? 2 ** bit : 0)).reduce((sum, value) => sum + value, 0)
  return { size: [width, height], frame, middle: colour(at(0.5, 0.5)), low: colour(at(0.5, 0.78)) }
}, image)

/** The first text, then what each picture shows together with the text before it. */
async function look(input: { id: string } & Record<string, unknown>) {
  const { content, isError } = await agent.client.callTool({ name: 'look_at_result', arguments: input })
  if (isError) throw new Error(JSON.stringify(content))
  type Facts = Record<string, unknown>
  let facts: Facts = {}
  const pictures: (Facts & Awaited<ReturnType<typeof readPicture>>)[] = []
  for (const [index, block] of content.entries()) {
    if (block.type === 'text' && !index) facts = JSON.parse(block.text) as Facts
    if (block.type !== 'image') continue
    const before = content[index - 1]
    pictures.push({ ...(before?.type === 'text' && JSON.parse(before.text) as Facts), ...(await readPicture(block)) })
  }
  return { facts, pictures }
}

let clip: string
let cube: string
beforeAll(async () => {
  ;({ profile } = await newProfile())
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  folder = join(profile, 'files')
  await mkdir(folder)
  access = await page.evaluate(async () => {
    const answer = await window.higgsflow.connectAgent('Codex')
    if (!answer.ok) throw new Error(answer.reason)
    return { address: answer.access.address, secret: answer.secret }
  })
  projectId = (await act('create_project', { name: 'Looks' })).id
  clip = await add('video', 'clip.mp4')
  cube = await add('3d', 'cube.glb', cubeGlb())
})

// A connection ends with its test.
beforeEach(async () => { agent = await enterAt(access.address, access.secret) })

it('shows an Agent real frames of a video, with the moments they have', async () => {
  const { facts, pictures } = await look({ id: clip })
  expect(facts).toEqual({ length: 6, sound: true })
  const size = [160, 90]
  expect(pictures).toMatchObject([
    { moment: 0, frame: 0, low: 'red', size }, { moment: 1.2, frame: 30, low: 'red', size }, { moment: 2.4, frame: 60, low: 'red', size },
    { moment: 3.6, frame: 90, low: 'blue', size }, { moment: 4.8, frame: 120, low: 'blue', size }, { moment: 5.96, frame: 149, low: 'blue', size },
  ])
  const part = await look({ id: clip, from: 2, to: 2.5 })
  expect(part.pictures.map(({ frame }) => frame)).toEqual([50, 52, 55, 57, 60, 62])
  // Three frames only.
  expect((await look({ id: clip, from: 5.9 })).pictures).toMatchObject([{ frame: 147 }, { frame: 148 }, { frame: 149 }])
  expect((await look({ id: clip, moment: 3.01 })).pictures).toMatchObject([{ moment: 3, frame: 75 }])
  expect((await look({ id: clip, moment: 100 })).pictures).toMatchObject([{ moment: 5.96, frame: 149 }])
})

it('makes sense of a video of one frame, of one that lasts an hour, and of one that does not say how long it is', async () => {
  const single = await add('video', 'single.mp4')
  expect(await look({ id: single })).toMatchObject({ facts: { length: 0.04, sound: false }, pictures: [{ moment: 0, size: [640, 360], middle: 'red' }] })
  expect((await look({ id: single, moment: 0 })).pictures).toMatchObject([{ size: [1280, 720] }])
  const hour = await look({ id: await add('video', 'hour.mp4') })
  expect(hour.facts).toEqual({ length: 3600, sound: false })
  expect(hour.pictures.map(({ moment }) => moment)).toEqual([0, 720, 1440, 2160, 2880, 3590])
  const streamed = await look({ id: await add('video', 'streamed.webm') })
  expect(streamed.facts.length).toBeCloseTo(4, 0)
  expect(streamed.pictures).toHaveLength(6)
  // One is longer than it says, and of the other the sound is longer than the picture.
  for (const [name, length, last] of [['beginsLater.mp4', 2.5, 2.46], ['soundLonger.mp4', 2, 0.96]] as const) {
    const { facts, pictures } = await look({ id: await add('video', name) })
    expect(facts.length).toBeCloseTo(length, 1)
    expect(pictures.at(-1)?.moment).toBe(last)
  }
})

it('shows an Agent a 3D model from its sides, and closer from the one it asks for', async () => {
  const { facts, pictures } = await look({ id: cube })
  expect(facts).toEqual({ faces: 12 })
  const size = [512, 512]
  expect(pictures).toMatchObject([
    { side: 'front', middle: 'red', size }, { side: 'left', middle: 'green', size },
    { side: 'back', middle: 'red and green', size }, { side: 'right', middle: 'red and blue', size },
  ])
  expect((await look({ id: cube, view: { tilt: 90 } })).pictures).toMatchObject([{ tilt: 90, middle: 'blue', size: [1024, 1024] }])
  expect((await look({ id: cube, view: { turn: 0, colours: false } })).pictures).toMatchObject([{ middle: 'grey' }])
})

it('tells the length of a sound, and why something cannot be looked at', async () => {
  expect((await look({ id: await add('audio', 'steps.m4a') })).facts.length).toBeCloseTo(6, 1)
  const refused = async (id: string) => agent.refused('look_at_result', { id })
  expect(await refused(await add('video', 'unplayable.mov'))).toBe('This Mac cannot play this video, so it gives no frames.')
  expect(await refused(await add('audio', 'unplayable.wav'))).toBe('This Mac cannot play this sound, so its length is not known.')
  const compressed = await add('3d', 'compressed.glb', cubeGlb({ needs: ['KHR_draco_mesh_compression'] }))
  expect(await refused(compressed)).toMatch(/^HiggsFlow cannot show this 3D model\./)
  expect(await refused(await add('3d', 'robot.fbx', Buffer.from('Kaydara FBX Binary  \0\x1a\0')))).toMatch(/^HiggsFlow cannot show 3D models in this format/)
})

it('holds on to what it looks at, and says so when a file is too much for it', async () => {
  // Whatever nothing holds is gone at once.
  await app.evaluate(() => {
    process.getBuiltinModule('node:v8').setFlagsFromString('--expose-gc')
    const collect = process.getBuiltinModule('node:vm').runInNewContext('gc') as () => void
    Object.assign(globalThis, { collecting: setInterval(collect, 5) })
  })
  expect((await look({ id: clip })).pictures).toHaveLength(6)
  await app.evaluate(() => clearInterval((globalThis as unknown as { collecting: NodeJS.Timeout }).collecting))

  await app.evaluate(({ app }) => {
    app.once('web-contents-created', (_event, contents) => contents.once('did-finish-load', () => contents.forcefullyCrashRenderer()))
  })
  expect(await agent.refused('look_at_result', { id: cube })).toBe('This Result is too large for HiggsFlow to look at, or its file is damaged. The user can try to open it.')
  expect((await look({ id: cube })).pictures).toHaveLength(4)
})

it('waits for frames that come late, and says so when one does not come', async () => {
  /** Has this happen in the pages in which Agents see, from now on. */
  const comeLate = (first: number, others: number) => app.evaluate(({ app }, script) => {
    const test = globalThis as unknown as { change?: (event: unknown, contents: Electron.WebContents) => void }
    if (test.change) app.off('web-contents-created', test.change)
    test.change = (_event, contents) => contents.once('did-finish-load', () => void contents.executeJavaScript(script))
    app.on('web-contents-created', test.change)
  }, `(${letVideosBeLate})(); Object.assign(window, { late: { first: ${first}, others: ${others} } })`)

  await comeLate(300, 300)
  expect((await look({ id: clip })).pictures.map(({ moment, frame }) => [moment, frame])).toEqual([[0, 0], [1.2, 30], [2.4, 60], [3.6, 90], [4.8, 120], [5.96, 149]])
  await comeLate(0, 60_000)
  expect(await agent.refused('look_at_result', { id: clip, moment: 3 })).toBe('This file could not be read just now, although it may be fine. Try again, or another moment if it is a video.')
  await expect.poll(() => readFile(join(profile, 'HiggsFlow errors.txt'), 'utf8').catch(() => '')).toContain('The file of a Result could not be read for an Agent')
  await comeLate(0, 0)
  expect((await look({ id: clip, moment: 3 })).pictures).toMatchObject([{ frame: 75 }])
})

it('looks at one Result at a time, whoever asks, and stops when an Agent has gone', async () => {
  // Counts the pages beside the window of the user.
  await app.evaluate(({ app }) => {
    const seen = { now: 0, most: 0, all: 0 }
    Object.assign(globalThis, { seen })
    app.on('web-contents-created', (_event, contents) => {
      seen.all++
      seen.most = Math.max(seen.most, ++seen.now)
      contents.once('destroyed', () => { seen.now-- })
    })
  })
  const seen = () => app.evaluate(() => (globalThis as unknown as { seen: { now: number; most: number; all: number } }).seen)
  const other = await enterAt(access.address, access.secret)
  const ask = ({ client }: typeof agent, id: string, signal?: AbortSignal) => client.callTool({ name: 'look_at_result', arguments: { id } }, { signal })
  const answers = await Promise.all([ask(agent, clip), ask(other, cube), ask(agent, cube), ask(other, clip)])
  expect(answers.map(({ content }) => content.filter(({ type }) => type === 'image').length)).toEqual([6, 4, 4, 6])
  await expect.poll(async () => (await seen()).now).toBe(0)
  const { most, all } = await seen()
  expect(all).toBe(4)
  // The one before may still be closing.
  expect(most).toBeLessThanOrEqual(2)

  const gone = new AbortController()
  const left = Array.from({ length: 10 }, () => ask(other, cube, gone.signal))
  await expect.poll(async () => (await seen()).now).toBe(1)
  gone.abort()
  expect((await Promise.allSettled(left)).map(({ status }) => status)).toEqual(Array(10).fill('rejected'))
  // Nobody waits behind the ten.
  expect((await ask(agent, clip)).content).toHaveLength(13)
  await expect.poll(async () => (await seen()).now).toBe(0)
  expect((await seen()).all).toBeLessThan(10)
})

it('logged no errors', () => expect(errors).toEqual([]))

// Elsewhere the app ends with its window.
it.runIf(process.platform === 'darwin')('needs no window of the user', async () => {
  const before = (await agent.client.callTool({ name: 'look_at_result', arguments: { id: clip } })).content
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)
  expect((await agent.client.callTool({ name: 'look_at_result', arguments: { id: clip } })).content).toEqual(before)
  expect((await agent.client.callTool({ name: 'look_at_result', arguments: { id: cube } })).content).toHaveLength(9)
})
