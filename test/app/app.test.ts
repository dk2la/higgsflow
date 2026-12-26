import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'

/** Walks through the built app like a user. The steps share one window and depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
const shots = process.env.HIGGSFLOW_SCREENSHOTS
const errors: string[] = []

const shot = async (name: string) => {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) })
}
const card = (name: string) => page.locator('.react-flow__node').filter({ has: page.locator(`input[value="${name}"]`) })

async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 })
  await page.mouse.move(to.x, to.y, { steps: 5 })
  await page.mouse.up()
}
async function centre(selector: ReturnType<Page['locator']>) {
  const box = (await selector.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

beforeAll(async () => {
  profile = await mkdtemp(join(tmpdir(), 'higgsflow-test-'))
  app = await _electron.launch({ args: ['.'], env: { ...process.env, HIGGSFLOW_USER_DATA: profile } as Record<string, string> })
  page = await app.firstWindow()
  page.setDefaultTimeout(4000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await page.waitForSelector('.react-flow__node')
  await page.waitForFunction(() => !document.querySelector('.status')!.textContent!.includes('Reading models'), null, { timeout: 40_000 })
}, 60_000)

afterAll(async () => {
  await app?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
})

it('shows the example with all its links', async () => {
  expect(await page.locator('.react-flow__node').count()).toBe(5)
  expect(await page.locator('.react-flow__edge').count()).toBe(5)
  await page.waitForTimeout(200)
  for (const box of await Promise.all((await page.locator('.react-flow__node').all()).map((each) => each.boundingBox()))) {
    expect(box!.x).toBeGreaterThan(216)
    expect(box!.x + box!.width).toBeLessThan(await page.evaluate(() => innerWidth))
  }
  await shot('1-example')
})

it('explains what is missing, then generates once it is kept', async () => {
  const scene = card('Scene 1')
  await scene.getByRole('button', { name: /Generate/ }).click()
  expect(await scene.getByRole('alert').textContent()).toBe('Keep a result in "Max" first.')
  await shot('2-problem')
  await card('Max').locator('.result').hover()
  await card('Max').getByTitle('Keep').click()
  await scene.getByRole('button', { name: /Generate/ }).click()
  await scene.locator('.result').waitFor()
  await shot('3-generated')
})

it('marks the scene outdated when the text passed down to it changes', async () => {
  expect(await card('Scene 1').getByText('Outdated').count()).toBe(0)
  await card('Scenario').getByLabel('Text').fill('Anna misses the tram.')
  await card('Scene 1').getByText('Outdated').waitFor()
})

it('trashes and restores a result', async () => {
  await card('Scene 1').locator('.result').hover()
  await card('Scene 1').getByTitle('Move to Trash').click()
  await page.getByRole('button', { name: /^Trash/ }).click()
  const panel = page.getByRole('complementary', { name: 'Trash' })
  await panel.locator('.result').hover()
  await panel.getByTitle('Restore').click()
  await card('Scene 1').locator('.result').waitFor()
})

it('makes a model group', async () => {
  await page.getByRole('button', { name: 'Model groups' }).click()
  await page.getByTitle('New group').click()
  const group = page.locator('.group').last()
  await group.getByLabel('Group name').fill('Anime clips')
  await group.getByPlaceholder('Add a model…').fill('kling v3')
  await group.locator('.row').first().click()
  await shot('4-groups')
  await card('Scene 1').locator('.picker').click()
  await card('Scene 1').getByText('Anime clips').waitFor()
  await shot('5-picker')
})

it('keeps links the new model cannot use, in red', async () => {
  await card('Scene 1').locator('.popover .row').filter({ hasText: 'Kling v3.0' }).last().click()
  await card('Scene 1').locator('.port.unsupported').waitFor()
  expect(await card('Scene 1').getByRole('alert').textContent()).toContain('Kling v3.0 has no "image references" input')
  expect(await page.locator('.react-flow__edge').count()).toBe(5)
  await shot('6-unsupported')
})

it('links a node made by dropping a link on empty space', async () => {
  await page.getByTitle('Close').click()
  await page.getByTitle('New project').click()
  await page.getByRole('toolbar').getByRole('button', { name: 'Text' }).click()
  const out = await centre(card('Text').locator('.react-flow__handle.source'))
  await drag(out, { x: out.x + 160, y: out.y + 40 })
  await page.locator('.menu').getByRole('button', { name: 'Image' }).click()
  await page.locator('.react-flow__edge').waitFor({ state: 'attached' })
  await card('Text').getByLabel('Text').fill('A quiet harbour')
  await card('Image').getByText('A quiet harbour').waitFor()
  await shot('7-new-project')
})

it('links two existing nodes by dragging between their dots, and unlinks with Backspace', async () => {
  await page.keyboard.press('Escape')
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 500 } })
  await page.locator('.react-flow__edge').click({ force: true })
  await page.keyboard.press('Backspace')
  await page.locator('.react-flow__edge').waitFor({ state: 'detached' })
  await drag(
    await centre(card('Text').locator('.react-flow__handle.source')),
    await centre(card('Image').locator('.react-flow__handle[data-handleid="prompt"]')),
  )
  await page.locator('.react-flow__edge').waitFor({ state: 'attached' })
})

it('remembers everything after a restart', async () => {
  await page.reload()
  await card('Text').getByText('A quiet harbour').waitFor()
  await page.getByRole('button', { name: 'Example: rainy city' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 5)
})

it('logged no errors', () => expect(errors).toEqual([]))
