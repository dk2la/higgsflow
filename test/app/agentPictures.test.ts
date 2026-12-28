import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { enterAt } from '../agents/helper'
import { boardShown, newProfile, openApp } from './open'

/** An Agent looks at pictures, which only the built app can draw. */
let app: ElectronApplication
let page: Page
let folder: string
let access: { address: string; secret: string }
let node: string
const errors: string[] = []

beforeAll(async () => {
  const { profile } = await newProfile()
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  folder = join(profile, 'pictures')
  await mkdir(folder)
  access = await page.evaluate(async () => {
    const answer = await window.higgsflow.connectAgent('Codex')
    if (!answer.ok) throw new Error(answer.reason)
    return { address: answer.access.address, secret: answer.secret }
  })
  ;({ id: node } = await act('add_node', { projectId: (await act('create_project', { name: 'Pictures' })).id, kind: 'image', x: 0, y: 0 }))
}, 60_000)

const enter = () => enterAt(access.address, access.secret)
type Agent = Awaited<ReturnType<typeof enter>>

/** Does an Action as the user. */
const act = (action: string, input: Record<string, unknown>) => app.evaluate(async (_electron, [name, given]) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.run({ kind: 'user' }, name, given)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.result as { id: string }
}, [action, input] as const)

/** Adds a file of the user's to the Node. Gives the id of the Result. */
async function add(name: string, content: Uint8Array): Promise<string> {
  await writeFile(join(folder, name), content)
  return (await act('add_file', { nodeId: node, path: join(folder, name) })).id
}

/** A picture whose left half is red and whose right half is blue, or nothing at all. */
const picture = async (type: string, width: number, height: number, right: string | null = '#0000ff') =>
  Buffer.from(await page.evaluate(async (given) => {
    const canvas = new OffscreenCanvas(given.width, given.height)
    const context = canvas.getContext('2d')!
    context.fillStyle = '#ff0000'
    context.fillRect(0, 0, given.width / 2, given.height)
    if (given.right) {
      context.fillStyle = given.right
      context.fillRect(given.width / 2, 0, given.width / 2, given.height)
    }
    return [...new Uint8Array(await (await canvas.convertToBlob({ type: given.type })).arrayBuffer())]
  }, { type, width, height, right }))

/** Says of a camera's photo that it has to be turned a quarter to the right. */
function lyingOnItsSide(jpeg: Buffer): Buffer {
  const exif = Buffer.from('ffe10022' + '457869660000' + '4d4d002a00000008' + '00010112000300000001' + '00060000' + '00000000', 'hex')
  return Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)])
}

/** What an Agent sees: how large it is, and its colour in the middle of the left, right, upper and lower edge. */
async function look(agent: Agent, id: string) {
  const { content, isError, structuredContent } = await agent.client.callTool({ name: 'look_at_result', arguments: { id } })
  expect([isError ?? false, structuredContent, content.length]).toEqual([false, undefined, 1])
  const [image] = content
  if (image?.type !== 'image') throw new Error('No image came')
  return page.evaluate(async ({ data, mimeType }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: mimeType }))
    const { width, height } = bitmap
    const context = new OffscreenCanvas(width, height).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const colourAt = (x: number, y: number) => {
      const [red, green, blue, alpha] = context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data as unknown as [number, number, number, number]
      return alpha < 20 ? 'nothing' : red > 200 && blue < 60 && green < 60 ? 'red' : blue > 200 && red < 60 && green < 60 ? 'blue' : 'other'
    }
    return {
      width, height, left: colourAt(5, height / 2), right: colourAt(width - 5, height / 2), top: colourAt(width / 2, 5), bottom: colourAt(width / 2, height - 5),
    }
  }, image)
}

it('shows an Agent a large picture smaller and a small one as it is, whatever kind of picture it is', async () => {
  const agent = await enter()
  expect(await look(agent, await add('large.png', await picture('image/png', 4000, 1000)))).toMatchObject({ width: 1568, height: 392, left: 'red', right: 'blue' })
  expect(await look(agent, await add('high.webp', await picture('image/webp', 1000, 2000)))).toMatchObject({ width: 784, height: 1568, left: 'red', right: 'blue' })
  expect(await look(agent, await add('small.jpg', await picture('image/jpeg', 300, 200)))).toMatchObject({ width: 300, height: 200, left: 'red', right: 'blue' })
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="100%" height="100%" fill="#00f"/><rect width="50%" height="100%" fill="#f00"/></svg>'
  expect(await look(agent, await add('drawing.svg', Buffer.from(drawing)))).toMatchObject({ width: 480, height: 270, left: 'red', right: 'blue' })
}, 60_000)

it('shows it as the user sees it: a photo the right way up, and nothing where it is transparent', async () => {
  const agent = await enter()
  expect(await look(agent, await add('photo.jpg', lyingOnItsSide(await picture('image/jpeg', 400, 200))))).toMatchObject({ width: 200, height: 400, top: 'red', bottom: 'blue' })
  expect(await look(agent, await add('cut out.png', await picture('image/png', 400, 200, null)))).toMatchObject({ width: 400, height: 200, left: 'red', right: 'nothing' })
}, 60_000)

it('says when a file is no picture, and several can be looked at at once', async () => {
  const agent = await enter()
  const damaged = await add('damaged.webp', Buffer.from('RIFF\u0010\u0000\u0000\u0000WEBPVP8 nothing', 'latin1'))
  const good = await add('good.png', await picture('image/png', 40, 20))
  const [refused, ...seen] = await Promise.all([agent.refused('look_at_result', { id: damaged }), look(agent, good), look(agent, good)])
  expect(refused).toBe('The file of this Result cannot be read as a picture. It may be damaged.')
  expect(seen).toMatchObject([{ width: 40, height: 20 }, { width: 40, height: 20 }])
  // It leaves nothing behind but the window of the user.
  await expect.poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().length)).toBe(1)
}, 60_000)

it('logged no errors', () => expect(errors).toEqual([]))
