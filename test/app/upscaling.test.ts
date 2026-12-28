import { copyFile, readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { jobIs } from '../standIn'
import { noEstimate, noNetwork, refusedWith } from '../standIn/failures'
import { boardShown, boardStill, cardOf, generateOn, newProfile, openApp, screenshot, workspace, type StandIn } from './open'

/** Upscales a Result and removes its background with the stand-in for Higgsfield's CLI, and quits in between. The steps depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
const errors: string[] = []

const media = (name: string) => join(import.meta.dirname, '..', 'media', name)
/** Where the files of the example Project are. */
const file = (name: string) => join(profile, 'HiggsFlow', 'Example rainy city', name)
const shot = (name: string) => screenshot(page, `upscaling ${name}`)
const card = (name: string) => cardOf(page, name)
const results = (name: string) => card(name).locator('.result')
const waiting = (name: string) => card(name).locator('.waiting')
const TOOL = 'Upscale or remove background'
const dialog = () => page.getByRole('dialog', { name: TOOL })
const part = (name: 'Upscale' | 'Remove background') => dialog().getByRole('region', { name })
const press = (name: string) => dialog().getByRole('button', { name, exact: true })
const viewer = (name: string) => page.locator('.viewer:not(.top)').and(page.getByRole('dialog', { name }))
const sent = async () => (await cli.calls('generate create')).map((args) => args.slice(2))
const JOB = 'https://example.com'

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}
/** Shows the whole Board, with no Node selected. */
async function fit() {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await boardStill(page)
}
/** Opens what can be done with a Result, from its card. */
async function workOn(name: string, at = 0) {
  await results(name).nth(at).hover()
  await results(name).nth(at).getByTitle(TOOL).click()
  await dialog().waitFor()
}
const closeDialog = async () => { await dialog().getByTitle('Close').click(); await dialog().waitFor({ state: 'detached' }) }
/** Does Actions in the core, past the window. */
const act = (...asked: { action: string; input: unknown }[]) => app.evaluate(async (_, asked) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.runTogether({ kind: 'user' }, asked)
  if (!outcome.ok) throw new Error(outcome.reason)
}, asked)
/** What is on the screen at a place of the first element that fits, from 0 to 1 across and down. */
async function colourAt(selector: string, across: number, down: number): Promise<string> {
  const box = (await page.locator(selector).first().boundingBox())!
  const picture = await page.screenshot({ clip: { x: Math.floor(box.x + box.width * across), y: Math.floor(box.y + box.height * down), width: 1, height: 1 } })
  const [red] = await page.evaluate(async (base64) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]))
    const context = new OffscreenCanvas(1, 1).getContext('2d')!
    context.drawImage(image, 0, 0)
    return [...context.getImageData(0, 0, 1, 1).data]
  }, picture.toString('base64')) as [number]
  return red < 50 ? 'black' : red > 220 ? 'white' : red > 70 && red < 110 ? 'nothing' : String(red)
}
/** In the cut out picture and video there is something white on the left. The picture has something black on the right. */
const isCutOut = async (selector: string) => {
  await expect.poll(() => colourAt(selector, 0.03, 0.04)).toBe('nothing')
  expect(await colourAt(selector, 0.28, 0.5)).toBe('white')
}

beforeAll(async () => {
  ;({ profile, cli } = await newProfile())
  for (const name of ['cutout.png', 'cutout.webm']) await copyFile(media(name), join(cli.files, name))
  await cli.answer('workspace list', workspace(500))
  await cli.answer('generate cost topaz_image', noEstimate)
  await launch()
  const id = crypto.randomUUID()
  await act(
    { action: 'add_node', input: { id, projectId: 'example', kind: 'image', name: 'Fox', x: -420, y: -260 } },
    { action: 'choose_model', input: { id, modelId: 'gpt_image_2_5' } },
    { action: 'write_text', input: { id, text: 'a red fox in the snow' } },
  )
  await generateOn(card('Fox')).click()
  await results('Fox').waitFor({ timeout: 20_000 })
  await fit()
}, 120_000)

it('shows what can be made of a Result, how large and for how many Credits, and why something cannot', async () => {
  await workOn('Fox')
  await press('Upscale · 2 credits').waitFor()
  await press('Remove background · 1 credit').waitFor()
  expect(await part('Upscale').getByRole('group', { name: 'Size' }).getByRole('button').allTextContents()).toEqual(['2×2k', '4×2k'])
  expect(await part('Upscale').getByLabel('Model').locator('option').allTextContents()).toEqual(['Topaz', 'Bytedance Image Upscale'])
  await shot('1-dialog')
  // This one can do it, but nobody can say what it takes.
  await part('Upscale').getByLabel('Model').selectOption('Topaz')
  await part('Upscale').getByText('Higgsfield names no price for this model').waitFor()
  expect(await part('Upscale').getByRole('group', { name: 'Size' }).getByRole('button').allTextContents()).toEqual(['2×320 × 200', '4×640 × 400'])
  expect(await press('Upscale · ? credits').isDisabled()).toBe(true)
  await shot('2-no-price')
  await part('Upscale').getByLabel('Model').selectOption('Bytedance Image Upscale')
  await part('Upscale').getByRole('button', { name: '4×' }).click()
  await press('Upscale · 2 credits').waitFor()
  expect(await sent()).toHaveLength(1)
})

it('upscales it beside the original, while the Node generates and the background is removed', async () => {
  await cli.answer('generate get', jobIs('in_progress'))
  await press('Upscale · 2 credits').click()
  await dialog().waitFor({ state: 'detached' })
  await expect.poll(() => waiting('Fox').allTextContents()).toEqual(['Being upscaled…'])
  expect((await sent()).at(-1)).toEqual(['bytedance_image_upscale', '--image_references', expect.any(String), '--remove_bg', 'false', '--resolution', '2k', '--json'])
  // Not the same once more, but the other.
  await workOn('Fox')
  await part('Upscale').getByText('"Fox" is already being upscaled.').waitFor()
  expect(await part('Upscale').getByRole('button').count()).toBe(0)
  await shot('3-already-going-on')
  await press('Remove background · 1 credit').click()
  await expect.poll(() => waiting('Fox').allTextContents()).toEqual(['Being upscaled…', 'Its background is being removed…'])
  await generateOn(card('Fox')).click()
  await expect.poll(() => waiting('Fox').count()).toBe(3)
  await fit()
  await shot('4-all-going-on')
  expect(await sent()).toHaveLength(4)
})

it('brings the new Results after a restart, each with what it was made from, and sends nothing twice', async () => {
  await app.close()
  await cli.answer('generate get', jobIs('completed', `${JOB}/cutout.png`))
  await launch()
  await expect.poll(() => results('Fox').count(), { timeout: 20_000 }).toBe(4)
  expect(await waiting('Fox').count()).toBe(0)
  expect(await sent()).toHaveLength(4)
  await fit()
  const facts: string[][] = []
  await results('Fox').first().locator('.open').click()
  for (let at = 0; at < 4; at++) {
    facts.push(await viewer('Fox').locator('.facts > div').allInnerTexts().then((all) => all.map((fact) => fact.replace(/\s+/g, ' '))))
    if (at < 3) await page.keyboard.press('ArrowDown')
  }
  expect(facts).toHaveLength(4)
  expect(facts.flat().filter((fact) => /from Fox/.test(fact)).toSorted()).toEqual(['background removed from Fox', 'upscaled from Fox'])
  expect(facts.flat()).toEqual(expect.arrayContaining(['model Bytedance Image Upscale', 'resolution 2k', 'used 2 credits', 'used 1 credit']))
  // It leads to the original, which is the oldest.
  const at = facts.findIndex((all) => all.includes('background removed from Fox'))
  for (let back = 3; back > at; back--) await page.keyboard.press('ArrowUp')
  await viewer('Fox').getByTitle('View the original').waitFor()
  await isCutOut('.viewer img')
  expect(await colourAt('.viewer img', 0.72, 0.5)).toBe('black')
  await shot('5-large')
  await viewer('Fox').getByTitle('View the original').click()
  await expect.poll(() => viewer('Fox').locator('.variants').innerText()).toContain('4 of 4')
  await viewer('Fox').getByRole('button', { name: 'Close' }).click()
}, 90_000)

it('shows on the Board and among what can go into a Port what is transparent, and leaves it so in the file', async () => {
  const cut = '.react-flow__node .result img[alt="Fox"]'
  await isCutOut(cut)
  await shot('6-on-the-board')
  const names = await app.evaluate(async () => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    return (await core.snapshot()).rows.results.flatMap((result) => (result.modelId === 'image_background_remover' ? result.file ?? [] : []))
  })
  expect(await readFile(file(names[0]!))).toEqual(await readFile(media('cutout.png')))
  await card('Fox').getByTitle(/^Choose for/).first().click()
  const picker = page.getByRole('dialog', { name: /^Choose for/ })
  await picker.locator('.thumb[title="Fox"] img[style]').first().waitFor()
  await expect.poll(() => colourAt('.popover .thumb[title="Fox"] img', 0.5, 0.05)).toBe('nothing')
  await shot('7-picks')
  await page.keyboard.press('Escape')
})

it('says on the Node and in the large view when it did not work, until it is tried again', async () => {
  await cli.answer('generate create', refusedWith(429, 'Too Many Requests'))
  await workOn('Fox', 3)
  await press('Remove background · 1 credit').click()
  const says = 'Removing the background of "Fox": The result was not sent: Higgsfield takes no more at the moment. Try again in a few minutes. You can try again.'
  await expect.poll(() => card('Fox').locator('.note').allTextContents()).toEqual([says.replace('was not sent', 'did not arrive')])
  await results('Fox').nth(3).locator('.pill').filter({ hasText: 'Did not work' }).waitFor()
  await shot('8-did-not-work')
  // Nobody knows whether this one was taken. Higgsfield names nothing like it.
  await cli.answer('generate create', noNetwork)
  await cli.answer('generate list', { json: [] })
  await workOn('Fox', 3)
  await press('Remove background · 1 credit').click()
  await card('Fox').getByText('Removing the background of "Fox": It is not known whether Higgsfield made the result').waitFor()
  await results('Fox').nth(3).locator('.open').click()
  await viewer('Fox').getByRole('button', { name: 'Look for it on Higgsfield' }).click()
  await page.getByRole('dialog', { name: 'Look on Higgsfield' }).getByRole('button', { name: 'Do not ask again' }).click()
  await viewer('Fox').locator('.note').filter({ hasText: 'Not recognised on Higgsfield. You can try again.' }).waitFor()
  await shot('9-large-did-not-work')
  await viewer('Fox').getByRole('button', { name: 'Close' }).click()
  await cli.answer('generate create', null)
})

it('says why there is nothing to press for a placeholder and for a file that is gone', async () => {
  await workOn('Anna')
  await expect.poll(() => dialog().locator('.hint').filter({ hasText: 'only a placeholder from practice' }).count()).toBe(2)
  expect(await dialog().locator('.primary').count()).toBe(0)
  await shot('10-practice')
  await closeDialog()
  const names = await app.evaluate(async () => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    return (await core.snapshot()).rows.results.flatMap((result) => (result.name === 'Fox' && result.modelId === 'gpt_image_2_5' ? result.file ?? [] : []))
  })
  await rename(file(names[0]!), join(profile, 'elsewhere.png'))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await results('Fox').nth(3).getByText('File is missing').waitFor()
  await workOn('Fox', 3)
  await expect.poll(() => dialog().locator('.hint').filter({ hasText: names[0]! }).count()).toBe(2)
  await closeDialog()
  await rename(join(profile, 'elsewhere.png'), file(names[0]!))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await results('Fox').nth(3).locator('img').waitFor()
})

it('removes the background of a video, and plays it over what shows that there is nothing', async () => {
  await cli.answer('generate cost video_background_remover', { json: { credits: 1 } })
  await cli.answer('generate cost topaz_video', noEstimate)
  await cli.answer('generate cost bytedance_video_upscale', { exit: 3, stderr: 'Error: Video input not found\n' })
  await cli.answer('generate get', jobIs('completed', `${JOB}/cutout.webm`))
  const id = crypto.randomUUID()
  await act(
    { action: 'add_node', input: { id, projectId: 'example', kind: 'video', name: 'Tram', x: -420, y: 460 } },
    { action: 'add_file', input: { nodeId: id, path: media('clip.mp4') } },
  )
  await results('Tram').locator('img[src]').waitFor()
  await fit()
  await workOn('Tram')
  await part('Upscale').getByText('Higgsfield names no price for this model before it has the files').waitFor()
  await press('Remove background · 1 credit').waitFor()
  await shot('11-video')
  // Nothing was sent to Higgsfield only to ask.
  expect(await cli.calls('upload create')).toEqual([])
  await press('Remove background · 1 credit').click()
  await expect.poll(() => results('Tram').count(), { timeout: 20_000 }).toBe(2)
  expect(await cli.calls('upload create')).toHaveLength(1)
  await results('Tram').first().locator('.still[style] img').waitFor()
  await fit()
  await results('Tram').first().locator('.open').click()
  await page.locator('.viewer video[data-shown]').waitFor()
  await page.keyboard.press('End')
  // The square is on the right by now. That of the still picture, on the left, is not to be seen any more.
  await expect.poll(() => colourAt('.viewer video', 0.65, 0.5)).toBe('white')
  expect(await colourAt('.viewer video', 0.1, 0.5)).toBe('nothing')
  await shot('12-video-large')
  await page.keyboard.press('Escape')
}, 90_000)

it('asks the user before an Agent upscales, and says for what', async () => {
  const resultId = await app.evaluate(async () => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const result = (await core.snapshot()).rows.results.find(({ name, modelId }) => name === 'Fox' && modelId === 'gpt_image_2_5')!
    await core.run({ kind: 'agent', name: 'Claude Code' }, 'upscale_result', { id: result.id, times: 2, credits: 2 })
    return result.id
  })
  const asked = page.locator('.approval')
  await asked.waitFor()
  expect(await asked.locator('header').innerText()).toBe('Claude Code wants to upscale “Fox”')
  expect(await asked.getByRole('listitem').innerText()).toMatch(/^Fox\s+upscaled · 2 credits$/)
  await shot('13-approval')
  await cli.answer('generate get', jobIs('completed', `${JOB}/fox.png`))
  await asked.getByRole('button', { name: /^Approve/ }).click()
  await expect.poll(() => results('Fox').count(), { timeout: 20_000 }).toBe(5)
  expect((await sent()).at(-1)![0]).toBe('bytedance_image_upscale')
  expect(resultId).toBeTruthy()
})

it('logged no errors', () => expect(errors).toEqual([]))
