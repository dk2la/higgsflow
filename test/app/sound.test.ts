import { copyFile, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { beforeAll, expect, it, vi } from 'vitest'
import type { AskedAction } from '../../src/core/actions'
import type { HiggsflowApi } from '../../src/preload'
import { boardShown, boardStill, cardOf, newProfile, openApp, screenshot } from './open'

/**
 * Adds and plays small sounds like a user. The steps share one window and depend on each other. `steps.m4a` lasts six seconds: it
 * is loud for two, silent for two, and half as loud for the last two.
 */
let app: ElectronApplication
let page: Page
let profile: string
const errors: string[] = []

vi.setConfig({ testTimeout: 40_000 })
const media = (name: string) => join(import.meta.dirname, '..', 'media', name)
const card = (name: string) => cardOf(page, name)
const shot = (name: string) => screenshot(page, `sound ${name}`)
/** One Result on a Node, by the name of its file. */
const result = (node: string, name: string) => card(node).locator('.result').filter({ has: page.getByLabel(name, { exact: true }) })

/** Gives a file to the button with this title on a Node, the way the dialog of the Mac would. */
const choose = (node: string, path: string) => card(node).locator('input[type="file"]').last().setInputFiles(path)
/** A copy of `steps.m4a` with a name of its own. */
async function sound(name: string): Promise<string> {
  await copyFile(media('steps.m4a'), join(profile, name))
  return join(profile, name)
}
/** A hum as a WAV file. `says` is how many bytes follow, as its beginning has it. */
function wave({ seconds = 2, says }: { seconds?: number; says?: number } = {}): Buffer {
  const samples = Buffer.alloc(seconds * 8000, Buffer.from(Array.from({ length: 8000 }, (_, at) => 128 + Math.round(100 * Math.sin(at / 4)))))
  const start = Buffer.alloc(44)
  start.write('RIFF')
  start.writeUInt32LE(says ?? 36 + samples.length, 4)
  start.write('WAVEfmt ', 8)
  for (const [at, value] of [[16, 16], [24, 8000], [28, 8000]] as const) start.writeUInt32LE(value, at)
  for (const [at, value] of [[20, 1], [22, 1], [32, 1], [34, 8]] as const) start.writeUInt16LE(value, at)
  start.write('data', 36)
  start.writeUInt32LE(says ?? samples.length, 40)
  return Buffer.concat([start, samples])
}
/** The files the app made to show Results, each with when it was written. */
async function kept(): Promise<Record<string, number>> {
  const folder = join(profile, 'previews')
  const names = await readdir(folder).catch(() => [])
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await stat(join(folder, name))).mtimeMs] as const)))
}
/** How high the shape of a sound is in the middle of each of its three parts, beside the highest place, to the nearest quarter. */
const shapeOf = (within: Locator) => within.locator('.shape').first().evaluate((shape) => {
  const heights = [...shape.children].map((bar) => bar.getBoundingClientRect().height)
  return [1, 3, 5].map((sixth) => Math.round((heights[Math.floor((heights.length * sixth) / 6)]! / Math.max(...heights)) * 4) / 4)
})

/** Does Actions as the user, for what these steps do not test. */
async function run(ask: (projectId: string, nodeId: (name: string) => string) => AskedAction[]) {
  const [projectId, nodes] = await page.evaluate(async () => {
    const { rows } = await (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.snapshot()
    return [rows.projects.at(-1)!.id, rows.nodes.map(({ id, name }) => [name, id] as const)]
  })
  const outcome = await page.evaluate((asked) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.run(asked), ask(projectId, (name) => new Map(nodes).get(name)!))
  if (!outcome.ok) throw new Error(outcome.reason)
}
/** Shows the whole Board, with no Node selected. */
async function fit() {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await boardStill(page)
}

beforeAll(async () => {
  ;({ profile } = await newProfile())
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  await run((projectId) => [
    { action: 'add_node', input: { projectId, kind: 'audio', name: 'Voice', x: 0, y: 0 } },
    { action: 'add_node', input: { projectId, kind: 'audio', name: 'Other', x: 340, y: 0 } },
    { action: 'add_node', input: { projectId, kind: 'video', name: 'Take', x: 680, y: 0 } },
  ])
  await card('Take').waitFor()
  await run((_, nodeId) => [{ action: 'choose_model', input: { id: nodeId('Take'), modelId: 'seedance_2_0' } }])
  await fit()
}, 90_000)

it('adds a sound of the user, and shows its shape and length, which are worked out once and not kept in the Project', async () => {
  await choose('Voice', await sound('line.m4a'))
  await result('Voice', 'line.m4a').getByText('0:06').waitFor()
  expect(await shapeOf(result('Voice', 'line.m4a'))).toEqual([1, 0, 0.5])
  const folder = join(profile, 'HiggsFlow', 'Film')
  expect(await readdir(folder)).toEqual(['Voice.m4a'])
  expect(await readFile(join(folder, 'Voice.m4a'))).toEqual(await readFile(media('steps.m4a')))
  await expect.poll(async () => Object.keys(await kept())).toHaveLength(1)
  await shot('1 shape')

  const made = await kept()
  const shownAgain = () => result('Voice', 'line.m4a').getByText('0:06').waitFor()
  await page.reload()
  await shownAgain()
  expect(await shapeOf(result('Voice', 'line.m4a'))).toEqual([1, 0, 0.5])
  expect(await kept()).toEqual(made)
  // It can be worked out again at any time.
  await rm(join(profile, 'previews'), { recursive: true })
  await page.reload()
  await shownAgain()
  await expect.poll(async () => Object.keys(await kept())).toEqual(Object.keys(made))
})

it('says that it cannot play a sound, and shows it in Finder', async () => {
  await choose('Other', media('unplayable.wav'))
  const unplayable = card('Other').locator('.result')
  await unplayable.getByText('HiggsFlow cannot play this sound').waitFor()
  expect(await unplayable.getByTitle('Play').count()).toBe(0)
  await shot('2 unplayable')
  await unplayable.getByRole('button', { name: 'Show in Finder' }).first().click()
  const shown = () => app.evaluate(() => (globalThis as { shownInFinder?: string[] }).shownInFinder ?? [])
  await expect.poll(shown).toEqual([expect.stringMatching(/\/HiggsFlow\/Film\/Other\.wav$/)])
})

it('refuses a damaged sound on the Node, also one that still plays', async () => {
  const whole = await readFile(media('steps.m4a'))
  const holed = Buffer.from(whole)
  holed.fill(0x55, 10_000, 14_000)
  const damaged = {
    'Half.m4a': whole.subarray(0, whole.length / 2), 'Holed.m4a': holed, 'Half.wav': wave().subarray(0, 8000),
    'Empty.wav': wave({ seconds: 0 }), 'Text.mp3': Buffer.from('This is no sound at all. '.repeat(40)),
  }
  for (const [name, content] of Object.entries(damaged)) {
    await writeFile(join(profile, name), content)
    await choose('Other', join(profile, name))
    await expect.poll(() => card('Other').getByRole('alert').textContent()).toBe(`“${name}” is damaged or not a sound this app can play, so it was not added.`)
  }
  expect(await card('Other').locator('.result').count()).toBe(1)
  // One that was written while it was recorded does not say how long it is, and is fine.
  for (const [name, content] of Object.entries({ 'Whole.wav': wave(), 'Recorded.wav': wave({ says: 0xffff_ffff }) })) {
    await writeFile(join(profile, name), content)
    await choose('Other', join(profile, name))
    await result('Other', name).getByText('0:02').waitFor()
  }
  expect(await card('Other').getByRole('alert').count()).toBe(0)
})

it('shows only the length of a very long sound', async () => {
  await writeFile(join(profile, 'Long.wav'), wave({ seconds: 601 }))
  await choose('Voice', join(profile, 'Long.wav'))
  const long = result('Voice', 'Long.wav')
  await long.getByText('10:01').waitFor()
  expect(await long.locator('.shape i').evaluateAll((bars) => new Set(bars.map((bar) => bar.getBoundingClientRect().height)).size)).toBe(1)
  await long.getByTitle('Play').click()
  await long.getByText(/0:0\d \/ 10:01/).waitFor()
  await long.getByTitle('Move to Trash').click()
  await long.waitFor({ state: 'detached' })
})

it('does the same with one that says how long it is only at its end', async () => {
  // Eleven minutes of silence. With all of them in the memory, there would be a shape.
  await choose('Voice', media('streamedLong.flac'))
  const long = result('Voice', 'streamedLong.flac')
  await long.getByText('11:00').waitFor()
  const [shape] = Object.entries(await kept()).toSorted(([, a], [, b]) => b - a)[0]!
  expect(JSON.parse(await readFile(join(profile, 'previews', shape), 'utf8'))).toEqual({ length: expect.closeTo(660, 0), peaks: [] })
  await long.getByTitle('Move to Trash').click()
  await long.waitFor({ state: 'detached' })
  // A short one is shown like any other.
  await choose('Voice', media('streamed.flac'))
  const short = result('Voice', 'streamed.flac')
  await short.getByText('0:04').waitFor()
  const [last] = Object.entries(await kept()).toSorted(([, a], [, b]) => b - a)[0]!
  expect((JSON.parse(await readFile(join(profile, 'previews', last), 'utf8')) as { peaks: number[] }).peaks).toHaveLength(360)
  await short.getByTitle('Move to Trash').click()
  await short.waitFor({ state: 'detached' })
})

it('plays a sound on its Node, and only one thing at a time, sounds and videos together', async () => {
  await choose('Take', media('clip.mp4'))
  const clip = card('Take').locator('.result')
  await clip.locator('img[src]').waitFor()
  await fit()
  const line = result('Voice', 'line.m4a')
  /** Its place on the Node. That on the screen also changes with the Board. */
  const place = () => line.evaluate((element: HTMLElement) => [element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight])
  const before = await place()
  /** What plays, and whether it has stopped. */
  const playing = () => page.locator('audio, video').evaluateAll((all) => all.map((each) => [each.tagName, (each as HTMLMediaElement).paused]))
  await line.getByTitle('Play').click()
  await line.getByText('0:01 / 0:06').waitFor()
  expect(await playing()).toEqual([['AUDIO', false]])
  await shot('3 playing')
  await line.getByTitle('Pause').click()
  await line.getByTitle('Play').waitFor()
  // The time that is shown follows a moment after the sound.
  await page.waitForTimeout(500)
  const stopped = await line.locator('.length').textContent()
  await page.waitForTimeout(1100)
  expect(await line.locator('.length').textContent()).toBe(stopped)
  expect(await place()).toEqual(before)

  await line.getByTitle('Play').click()
  await expect.poll(playing).toEqual([['AUDIO', false]])
  await clip.getByTitle('Play').click()
  await expect.poll(playing).toEqual([['VIDEO', false]])
  await line.getByText(/^0:06$/).waitFor()
  await line.getByTitle('Play').click()
  await expect.poll(playing).toEqual([['AUDIO', false]])
  await clip.getByTitle('Play').waitFor()
  await line.getByTitle('Pause').click()
})

it('plays on in the large view, where the user jumps within a sound, and starts nothing on the Board', async () => {
  const before = await page.locator('.react-flow__node').count()
  const line = result('Voice', 'line.m4a')
  await line.getByTitle('Play').click()
  await line.getByText(/0:0[1-4] \/ 0:06/).waitFor()
  await line.getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'line.m4a' })
  const heard = () => page.locator('audio').evaluate((element) => { const { currentTime, paused, loop, muted } = element as HTMLAudioElement; return { at: Math.round(currentTime * 10) / 10, paused, loop, muted } })
  // It goes on where the Node was.
  expect(await heard()).toMatchObject({ paused: false, loop: false, muted: false })
  expect((await heard()).at).toBeGreaterThanOrEqual(1)
  await page.keyboard.press('Space')
  await expect.poll(async () => (await heard()).paused).toBe(true)
  expect(await shapeOf(viewer)).toEqual([1, 0, 0.5])

  // The shape itself is where to jump: a click goes to that place, and dragging along with the mouse.
  const shape = (await viewer.getByLabel('Position').boundingBox())!
  const at = (part: number) => [shape.x + shape.width * part, shape.y + shape.height / 2] as const
  await page.mouse.click(...at(0.75))
  await expect.poll(async () => (await heard()).at).toBeCloseTo(4.5, 1)
  await viewer.getByText('0:04.5', { exact: false }).waitFor()
  await shot('4 large')
  await page.mouse.move(...at(0.75))
  await page.mouse.down()
  await page.mouse.move(...at(0.5), { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await heard()).at).toBeCloseTo(3, 1)
  for (const [key, expected] of [['ArrowRight', 4], ['ArrowLeft', 3], ['Home', 0], ['ArrowLeft', 0], ['End', 6], [',', 6], ['.', 6], ['Home', 0]] as const) {
    await page.keyboard.press(key)
    await expect.poll(async () => (await heard()).at, { message: `after ${key}` }).toBeCloseTo(expected, 1)
  }
  expect(await viewer.getByTitle(/frame/).count()).toBe(0)
  await page.keyboard.press('l')
  await page.keyboard.press('m')
  await expect.poll(heard).toEqual({ at: 0, paused: true, loop: true, muted: true })
  await page.keyboard.press('l')
  await page.keyboard.press('m')
  for (const key of ['t', 'a', 'Backspace', 'ControlOrMeta+d', 'g']) await page.keyboard.press(key)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  expect(await page.locator('.react-flow__node').count()).toBe(before)
  expect(await page.locator('audio').count()).toBe(0)
})

it('knows the length of a sound that does not say it, and jumps in it', async () => {
  await choose('Other', media('streamed.flac'))
  await result('Other', 'streamed.flac').getByText('0:04').waitFor()
  await result('Other', 'streamed.flac').getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'streamed.flac' })
  await viewer.getByText('0:00.00 / 0:04.00').waitFor()
  const shape = (await viewer.getByLabel('Position').boundingBox())!
  await page.mouse.click(shape.x + shape.width / 2, shape.y + shape.height / 2)
  await expect.poll(() => page.locator('audio').evaluate((element) => (element as HTMLAudioElement).currentTime)).toBeCloseTo(2, 1)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
})

it('goes from variant to variant', async () => {
  await choose('Voice', await sound('hum.m4a'))
  await result('Voice', 'hum.m4a').getByText('0:06').waitFor()
  await fit()
  const viewer = (name: string) => page.getByRole('dialog', { name })
  const isPaused = () => page.locator('audio').evaluate((element) => (element as HTMLAudioElement).paused)
  await result('Voice', 'hum.m4a').getByTitle('View large').click()
  await viewer('hum.m4a').getByText('1 of 2').waitFor()
  expect(await isPaused()).toBe(true)
  await page.keyboard.press('Space')
  await expect.poll(isPaused).toBe(false)
  // While one plays, the next plays from its start.
  await page.keyboard.press('ArrowDown')
  await viewer('line.m4a').getByText('2 of 2').waitFor()
  await expect.poll(isPaused).toBe(false)
  await viewer('line.m4a').getByTitle(/^Previous variant/).click()
  await viewer('hum.m4a').waitFor()
  expect(await page.locator('audio').count()).toBe(1)
  await page.keyboard.press('Escape')
  await shot('5 variants')

  // One that cannot be played is a variant like the others.
  await card('Other').locator('.result').filter({ hasText: 'HiggsFlow cannot play this sound' }).getByTitle('View large').click()
  await viewer('unplayable.wav').getByText('HiggsFlow cannot play this sound').waitFor()
  expect(await viewer('unplayable.wav').getByLabel('Position').count()).toBe(0)
  expect(await viewer('unplayable.wav').getByRole('button', { name: 'Show in Finder' }).count()).toBe(1)
  await page.keyboard.press('Escape')
})

it('puts a sound straight into a Port, and on the Board where it is dropped', async () => {
  const port = card('Take').locator('[data-port="audio_references"]')
  await port.getByTitle('Choose for audio references').click()
  await port.getByRole('button', { name: 'line.m4a' }).locator('.shape').waitFor()
  await port.getByRole('button', { name: 'Add a sound from this Mac…' }).waitFor()
  await shot('6 choosing')
  await port.locator('input[type="file"]').setInputFiles(media('steps.m4a'))
  await port.getByTitle('Remove steps.m4a from audio references').locator('.shape').waitFor()
  // While a file is dragged, only its type is known.
  const takes = (node: string, type: string) => card(node).evaluate((element, type) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([], 'dragged', { type }))
    return !element.querySelector('.node')!.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }))
  }, type)
  expect(await Promise.all([takes('Take', 'audio/mpeg'), takes('Voice', 'audio/mpeg')])).toEqual([true, false])
  await shot('7 in a port')

  const input = card('Voice').locator('input[type="file"]').last()
  await input.evaluate((element) => element.addEventListener('change', (event) => {
    event.stopImmediatePropagation()
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add((element as HTMLInputElement).files![0]!)
    document.querySelector('.react-flow__pane')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX: 400, clientY: 700 }))
  }, { once: true, capture: true }))
  await input.setInputFiles(await sound('dropped.m4a'))
  await result('Audio', 'dropped.m4a').getByText('0:06').waitFor()
})

it('logged no errors', () => expect(errors).toEqual([]))
