import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { CUBE_IN_FILES, cubeGlb, cubeGltf, onePixel, SQUARE_IN_FILES, TRIANGLES } from '../media/models3d'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'

/**
 * Adds, turns and saves views of small 3D models like a user. The steps share one window and depend on each other. The cube
 * has a side of each colour: red in front, green on its left, blue above.
 */
let app: ElectronApplication
let page: Page
let profile: string
const errors: string[] = []
/** The addresses the page asked for. */
const asked: string[] = []

const card = (name: string) => cardOf(page, name)
const shot = (name: string) => screenshot(page, `3d ${name}`)
const large = () => page.getByRole('dialog')
const canvas = () => large().locator('canvas[data-open="true"]')

/** Gives a file to the button of a Node, the way the dialog of the Mac would. */
async function choose(node: string, name: string, content: Buffer | string) {
  const path = join(profile, name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
  await card(node).locator('input[type="file"]').last().setInputFiles(path)
}

type Pixel = [red: number, green: number, blue: number]
/** What is in the middle of a picture, given as the content of a file. */
const middleOf = (picture: Buffer): Promise<Pixel> => page.evaluate(async (base64) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]))
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
  context.drawImage(bitmap, 0, 0)
  return [...context.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data].slice(0, 3) as [number, number, number]
}, picture.toString('base64'))
/** Names a colour by the channels that are strong in it. */
function nameOf([red, green, blue]: Pixel): string {
  const most = Math.max(red, green, blue)
  const strong = [red, green, blue].map((channel) => (channel > most * 0.65 ? 1 : 0)).join('')
  return { 100: 'red', '010': 'green', '001': 'blue', 110: 'yellow', 101: 'magenta', '011': 'cyan', 111: 'grey' }[strong]!
}
/** The colour in the middle of the model that is shown large. */
const shown = async () => nameOf(await middleOf(await canvas().screenshot()))
const still = (node: string) => card(node).locator('.result img').first()
const stillMiddle = async (node: string) => nameOf(await middleOf(await still(node).screenshot()))

/** Drags by parts of the height of the canvas: all of it is a whole turn. */
async function dragBy(right: number, down: number, key?: 'Shift') {
  const box = (await canvas().boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  if (key) await page.keyboard.down(key)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + right * box.height, y + down * box.height, { steps: 4 })
  await page.mouse.up()
  if (key) await page.keyboard.up(key)
}

const run = (action: string, input: unknown) => app.evaluate(async (_electron, [action, input]) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  return core.run({ kind: 'agent', name: 'Claude Code' }, action, input)
}, [action, input] as const)
const rows = () => app.evaluate(async () => (await (await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore).snapshot()).rows)
const results = async () => (await rows()).results.filter(({ projectId }) => projectId !== 'example')

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  page.on('request', (request) => asked.push(request.url()))
  await boardShown(page)
}

beforeAll(async () => {
  ;({ profile } = await newProfile())
  await launch()
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  await page.getByLabel('Project name').blur()
  const { projects } = await rows()
  for (const [index, name] of ['Cube', 'Other', 'Formats', 'Unknown', 'Files'].entries()) {
    await run('add_node', { projectId: projects.at(-1)!.id, kind: '3d', name, x: index * 340, y: 0 })
    await card(name).waitFor()
  }
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
}, 90_000)

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') await shot(`failed: ${task.name}`)
})

afterAll(async () => {
  await app?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
}, 30_000)

it('shows a still picture of a model on its Node, which is made once', async () => {
  await choose('Cube', 'cube.glb', cubeGlb())
  await still('Cube').waitFor()
  await expect.poll(() => stillMiddle('Cube'), { timeout: 15_000 }).toBe('red')
  await shot('1 on its node')
  const kept = async () => {
    const folder = join(profile, 'previews')
    return Promise.all((await readdir(folder)).map(async (name) => [name, (await stat(join(folder, name))).mtimeMs]))
  }
  await expect.poll(kept).toHaveLength(1)
  const before = await kept()
  await app.close()
  await launch()
  await expect.poll(() => stillMiddle('Cube')).toBe('red')
  expect(await kept()).toEqual(before)
  expect(await readdir(join(profile, 'HiggsFlow', 'Film'))).toEqual(['Cube.glb'])
})

it('turns, moves and zooms a model in the large view', async () => {
  await card('Cube').getByTitle('View large').click()
  await canvas().waitFor()
  await large().getByText('12 faces').waitFor()
  await expect.poll(shown).toBe('red')
  await shot('2 large')
  // The first view is 30 degrees to its left already.
  await dragBy(-1 / 6, 0)
  await expect.poll(shown).toBe('green')
  await dragBy(0, 0.3)
  await expect.poll(shown).toBe('blue')
  await shot('3 from above')
  await large().getByTitle('Whole model (Home)').click()
  await expect.poll(shown).toBe('red')

  const corner = async () => nameOf(await middleOf(await page.screenshot({ clip: await canvas().boundingBox().then((box) => ({ x: box!.x + 10, y: box!.y + 10, width: 9, height: 9 })) })))
  expect(await corner()).toBe('grey') // nothing but the background
  await canvas().hover()
  for (let turns = 0; turns < 20; turns++) await page.mouse.wheel(0, -200)
  await expect.poll(corner).toBe('red')
  await page.keyboard.press('Home')
  await dragBy(0.7, 0, 'Shift')
  await expect.poll(shown).toBe('grey')
  // Letting go outside does not close it.
  await dragBy(-2, 0)
  await canvas().waitFor()
})

it('has keys for the same, which start nothing on the Board', async () => {
  await page.keyboard.press('Home')
  for (let presses = 0; presses < 4; presses++) await page.keyboard.press('ArrowRight')
  await expect.poll(shown).toBe('green')
  await page.keyboard.press('Home')
  for (let presses = 0; presses < 4; presses++) await page.keyboard.press('ArrowLeft')
  await expect.poll(shown).toBe('red')
  for (let presses = 0; presses < 4; presses++) await page.keyboard.press('ArrowLeft')
  await expect.poll(shown).toBe('magenta')
  await page.keyboard.press('Home')
  await page.keyboard.press('c')
  await expect.poll(shown).toBe('grey')
  await shot('4 without colours')
  expect(await large().getByTitle('Colours (C)').getAttribute('aria-pressed')).toBe('false')
  await large().getByTitle('Colours (C)').click()
  await expect.poll(shown).toBe('red')
  expect((await rows()).nodes.filter(({ projectId }) => projectId !== 'example')).toHaveLength(5)
})

it('saves the view as an Asset, which looks the same, and undo takes it back', async () => {
  await page.keyboard.press('Home')
  for (let presses = 0; presses < 4; presses++) await page.keyboard.press('ArrowRight')
  await expect.poll(shown).toBe('green')
  const seen = await canvas().screenshot()
  await large().getByRole('button', { name: 'Save view' }).click()
  await large().getByRole('button', { name: 'Saved to Assets' }).waitFor({ timeout: 15_000 })
  const saved = await readFile(join(profile, 'HiggsFlow', 'Film', 'cube view.png'))
  expect([saved.readUInt32BE(16), saved.readUInt32BE(20)]).toEqual([1920, 1080])
  // Every tenth of the way across and down shows the same colour, give or take the edges.
  const spots = (picture: Buffer) => page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]))
    const context = new OffscreenCanvas(320, 180).getContext('2d', { willReadFrequently: true })!
    context.drawImage(bitmap, 0, 0, 320, 180)
    return Array.from({ length: 81 }, (_, spot) => [...context.getImageData(32 * (1 + (spot % 9)), 18 * (1 + Math.floor(spot / 9)), 1, 1).data])
  }, picture.toString('base64'))
  const [here, there] = [await spots(seen), await spots(saved)]
  const different = here.filter((pixel, spot) => pixel.some((channel, index) => Math.abs(channel - there[spot]![index]!) > 25))
  expect(different.length).toBeLessThan(5)

  // Turning on makes it a view that is not saved yet.
  await page.keyboard.press('ArrowRight')
  await large().getByRole('button', { name: 'Save view' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Assets/ }).click()
  const asset = page.getByRole('complementary', { name: 'Assets' }).locator('img[alt="cube view"]')
  await asset.waitFor()
  await shot('5 view in assets')
  await page.keyboard.press('ControlOrMeta+Z')
  await asset.waitFor({ state: 'detached' })
  await page.keyboard.press('ControlOrMeta+Shift+Z')
  await asset.waitFor()
  await page.locator('.result:has([alt="cube view"])').getByTitle('View large').click()
  await page.getByRole('dialog', { name: 'cube view' }).locator('.facts').getByText('cube.glb').waitFor()
  await page.keyboard.press('Escape')
  await page.getByTitle('Close').click()
})

it('draws the view an Agent asks for', async () => {
  const model = (await results()).find(({ kind }) => kind === '3d')!
  for (const [view, colour] of [
    [{ turn: 0, tilt: 0 }, 'red'], [{ turn: 90, tilt: 0 }, 'green'], [{ turn: 180, tilt: 0 }, 'yellow'], [{ turn: 270, tilt: 0 }, 'magenta'],
    [{ tilt: 90 }, 'blue'], [{ tilt: -90 }, 'cyan'], [{ turn: 0, colours: false }, 'grey'],
  ] as const) {
    const outcome = await run('save_view', { resultId: model.id, view })
    if (!outcome.ok) throw new Error(outcome.reason)
    const { file } = (await results()).find(({ id }) => id === (outcome.result as { id: string }).id)!
    expect(nameOf(await middleOf(await readFile(join(profile, 'HiggsFlow', 'Film', file!))))).toBe(colour)
  }
})

it('shows what is inside a file, and loads nothing from outside it', async () => {
  asked.length = 0
  await choose('Other', 'textured.glb', cubeGlb({ front: onePixel([0, 0, 255]) }))
  await expect.poll(() => stillMiddle('Other'), { timeout: 15_000 }).toBe('blue')
  await writeFile(join(profile, 'secret.png'), onePixel([0, 0, 255]))
  for (const address of ['https://example.com/a.png', '//example.com/b.png', `file://${profile}/secret.png`, '../secret.png', 'higgsflow-media://result/other']) {
    const before = (await results()).length
    await choose('Other', 'curious.glb', cubeGlb({ front: address }))
    await expect.poll(async () => (await results()).length).toBe(before + 1)
  }
  await expect.poll(() => card('Other').locator('.result img[src]').count(), { timeout: 15_000 }).toBe(6)
  await card('Other').getByTitle('View large').first().click()
  await canvas().waitFor()
  await large().getByText('12 faces · some of its files are missing').waitFor()
  await expect.poll(shown).toBe('grey')
  await shot('6 incomplete')
  await page.keyboard.press('Escape')
  const own = /^(blob|data):|^higgsflow-media:\/\/result\/[0-9a-f-]{36}$|\/out\/renderer\/assets\//
  expect(asked.filter((url) => !own.test(url))).toEqual([])
  // The library says that it could not load them. Nothing was stopped by the last line of defence, because nothing got there.
  expect(errors.filter((error) => !error.includes('Couldn\'t load texture'))).toEqual([])
  errors.length = 0
})

it('shows the other formats it knows', async () => {
  const files = { 'cube.gltf': cubeGltf(), 'triangle.obj': TRIANGLES.obj, 'triangle.stl': TRIANGLES.stl, 'triangle.ply': TRIANGLES.ply }
  for (const [name, content] of Object.entries(files)) {
    await choose('Formats', name, content)
    await card('Formats').locator(`img[alt="${name}"][src]`).waitFor({ timeout: 15_000 })
  }
  await card('Formats').getByTitle('View large').first().click()
  // The newest comes first.
  for (const faces of ['1 face', '1 face', '1 face', '12 faces']) {
    await large().getByText(faces, { exact: true }).waitFor()
    await canvas().waitFor()
    await expect.poll(shown).toBe(faces === '12 faces' ? 'red' : 'grey')
    await page.keyboard.press('ArrowDown')
  }
  await shot('7 other formats')
  await page.keyboard.press('Escape')
})

it('shows a model of several files, and says when one is missing', async () => {
  for (const [folder, files, main, colour] of [['cube', CUBE_IN_FILES, 'scene.gltf', 'blue'], ['square', SQUARE_IN_FILES, 'square.obj', 'green']] as const) {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(profile, folder, name)), { recursive: true })
      await writeFile(join(profile, folder, name), content)
    }
    await choose('Files', `${folder}/${main}`, files[main as keyof typeof files])
    await card('Files').locator(`img[alt="${main}"][src]`).waitFor({ timeout: 15_000 })
    await expect.poll(() => stillMiddle('Files')).toBe(colour)
  }
  await card('Files').getByTitle('View large').last().click()
  await canvas().waitFor()
  expect(await large().locator('.about').first().textContent()).toBe('12 faces')
  await expect.poll(shown).toBe('blue')
  await page.keyboard.press('Escape')
  await shot('8 several files')

  const folder = join(profile, 'HiggsFlow', 'Film', 'Files')
  await rename(join(folder, 'points.bin'), join(profile, 'points.bin'))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await card('Files').getByText('File is missing').waitFor()
  await rename(join(profile, 'points.bin'), join(folder, 'points.bin'))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await card('Files').getByText('File is missing').waitFor({ state: 'detached' })

  // A picture that was not there when the model was added is only left out.
  await choose('Files', 'alone/square.obj', SQUARE_IN_FILES['square.obj'])
  await expect.poll(() => card('Files').locator('.result').count()).toBe(3)
  await still('Files').and(page.locator('[src]')).waitFor()
  await card('Files').getByTitle('View large').first().click()
  await large().getByText('some of its files are missing').waitFor()
  await page.keyboard.press('Escape')
})

it('waits for the files of a model that come late', async () => {
  // Every file of a Result is asked for here.
  const answerAfter = (wait: number) => app.evaluate(async (_electron, wait) => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore as Core & { late: number; fileOf: Core['fileOf'] }
    if (core.late === undefined) {
      const { fileOf } = core
      core.fileOf = async (id, name) => {
        if (name !== undefined) await new Promise((resolve) => setTimeout(resolve, core.late))
        return fileOf(id, name)
      }
    }
    core.late = wait
  }, wait)
  await answerAfter(1500)
  for (const [path, files, main, colour] of [['cube/scene.gltf', CUBE_IN_FILES, 'scene.gltf', 'blue'], ['square/square.obj', SQUARE_IN_FILES, 'square.obj', 'green']] as const) {
    const before = (await results()).length
    await choose('Files', path, files[main as keyof typeof files])
    await expect.poll(async () => (await results()).length).toBe(before + 1)
    await still('Files').and(page.locator('[src]')).waitFor()
    expect(await stillMiddle('Files')).toBe(colour)
  }
  await answerAfter(0)
})

it('draws a still picture again if the graphics card failed, and keeps no empty one', async () => {
  // When the process of Chromium that draws dies, what it drew is empty, or cannot be read.
  for (const how of ['empty', 'lost'] as const) {
    await page.evaluate((how) => {
      const { convertToBlob } = OffscreenCanvas.prototype
      OffscreenCanvas.prototype.convertToBlob = function (options) {
        OffscreenCanvas.prototype.convertToBlob = convertToBlob
        if (how === 'lost') this.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext()
        const read = how === 'lost' ? this : new OffscreenCanvas(this.width, this.height)
        if (how === 'empty') read.getContext('2d')
        return read.convertToBlob(options)
      }
    }, how)
    await choose('Files', `${how}.glb`, cubeGlb())
    await card('Files').locator(`img[alt="${how}.glb"][src]`).waitFor()
    expect(await stillMiddle('Files')).toBe('red')
  }
})

it('draws the large view again after the graphics card failed', async () => {
  await card('Cube').getByTitle('View large').click()
  await canvas().waitFor()
  for (let presses = 0; presses < 4; presses++) await page.keyboard.press('ArrowRight')
  await expect.poll(shown).toBe('green')
  const middle = async () => middleOf(await canvas().screenshot())
  const before = await middle()
  await canvas().evaluate((canvas: HTMLCanvasElement) => new Promise<void>((resolve) => {
    const card = canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!
    canvas.addEventListener('webglcontextlost', () => setTimeout(() => card.restoreContext()))
    canvas.addEventListener('webglcontextrestored', () => resolve())
    card.loseContext()
  }))
  // The same side in the same light, without touching it.
  await expect.poll(middle).toEqual(before)
  await page.keyboard.press('Escape')
})

it('says that it cannot show a format, and shows the file in Finder', async () => {
  const files = { 'robot.fbx': 'Kaydara FBX Binary  \0\x1a\0', 'packed.glb': cubeGlb({ needs: ['KHR_draco_mesh_compression'] }) }
  const cards = card('Unknown').locator('.result')
  for (const [index, [name, content]] of Object.entries(files).entries()) {
    await choose('Unknown', name, content)
    // The next one could be added faster, and then they stand the other way round.
    await expect.poll(() => cards.count()).toBe(index + 1)
  }
  await expect.poll(() => cards.getByText('HiggsFlow cannot show this 3D model').count(), { timeout: 15_000 }).toBe(2)
  await shot('9 unknown format')
  await cards.last().getByText('Show in Finder').click()
  const inFinder = () => app.evaluate(() => (globalThis as { shownInFinder?: string[] }).shownInFinder ?? [])
  await expect.poll(inFinder).toEqual([expect.stringMatching(/\/HiggsFlow\/Film\/Unknown\.fbx$/)])
  expect(await readFile(join(profile, 'HiggsFlow', 'Film', 'Unknown.fbx'), 'latin1')).toBe(files['robot.fbx'])

  await cards.last().getByTitle('View large').click()
  await large().getByText('HiggsFlow cannot show this 3D model').waitFor()
  expect(await large().getByRole('button', { name: 'Save view' }).count()).toBe(0)
  await page.keyboard.press('s')
  await large().getByRole('button', { name: 'Show in Finder' }).click()
  await expect.poll(async () => (await inFinder()).length).toBe(2)
  await page.keyboard.press('Escape')
  const model = (await results()).find(({ name }) => name === 'robot.fbx')!
  expect(await run('save_view', { resultId: model.id })).toMatchObject({ ok: false, reason: 'HiggsFlow cannot show "robot.fbx", so there is no picture of it.' })
})

it('refuses a damaged file on the Node', async () => {
  const before = (await results()).length
  const whole = cubeGlb()
  const wrong = Buffer.from(whole)
  wrong.fill('?', 20, 60)
  await choose('Unknown', 'short.glb', whole.subarray(0, whole.length - 200))
  await expect.poll(() => card('Unknown').getByRole('alert').textContent()).toContain('short.glb')
  await shot('10 damaged')
  for (const [name, content] of [['wrong.glb', wrong], ['empty.obj', 'o Nothing\n']] as const) {
    await choose('Unknown', name, content)
    await expect.poll(() => card('Unknown').getByRole('alert').textContent())
      .toBe(`“${name}” is damaged or not a 3D model this app knows, so it was not added.`)
  }
  expect((await results()).length).toBe(before)
})

it('takes a model that is dropped on the Board', async () => {
  const before = (await rows()).nodes.length
  const path = join(profile, 'dropped.obj')
  await writeFile(path, TRIANGLES.obj)
  // Only a file that was chosen or dropped has a path, so an input that is not on the page chooses it.
  const input = await page.evaluateHandle(() => Object.assign(document.createElement('input'), { type: 'file' }))
  await input.setInputFiles(path)
  await input.evaluate((input) => {
    const data = new DataTransfer()
    data.items.add(input.files![0]!)
    const board = document.querySelector('.react-flow__pane')!
    for (const type of ['dragover', 'drop']) {
      board.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: 700, clientY: 200, dataTransfer: data }))
    }
  })
  await card('3D').locator('img[alt="dropped.obj"][src]').waitFor({ timeout: 15_000 })
  expect((await rows()).nodes).toHaveLength(before + 1)
})
