import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'
import { _electron, type ElectronApplication, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { enterAt, status } from '../agents/helper'
import { prototypeExample, prototypeFilm, prototypeState, stored } from '../core/prototypeData'
import type { HiggsflowApi } from '../../src/preload'

/**
 * Walks through the built app like a user. The steps share one window and depend on each other.
 * The window is never shown: Playwright's mouse and keys go to the page, not to the Mac.
 */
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

/** The only folder in which the app looks for programs. Without it, it looks everywhere. */
let programs: string | undefined
const unseenEnv = () => ({ ...process.env, ...(programs && { HIGGSFLOW_PROGRAMS: programs }), HIGGSFLOW_USER_DATA: profile, HIGGSFLOW_FILES: join(profile, 'HiggsFlow'), HIGGSFLOW_UNSEEN: '1' }) as Record<string, string>

/** Starts the app and waits until the Board is there, or the question that takes its place when the data does not open. */
async function launch({ opens = true } = {}) {
  app = await _electron.launch({ args: ['.'], env: unseenEnv() })
  page = await app.firstWindow()
  page.setDefaultTimeout(4000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  // Trying the backups takes seconds on a busy computer, and so does creating the database at the first start.
  if (!opens) return void (await page.waitForSelector('[role=alertdialog]', { timeout: 30_000 }))
  await opened()
}
async function opened() {
  await page.waitForSelector('.react-flow__node', { timeout: 30_000 })
  await page.waitForFunction(() => !document.querySelector('.status')!.textContent!.includes('Reading models'), null, { timeout: 40_000 })
}

/** Does an Action in the core as an Agent, past the window. With `unheard`, the window is not told. */
const asAgent = (action: string, input: unknown, unheard = false) =>
  app.evaluate(async ({ BrowserWindow }, [action, input, unheard]) => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const { webContents } = BrowserWindow.getAllWindows()[0]!
    const send = webContents.send
    if (unheard) webContents.send = () => {}
    const outcome = await core.run({ kind: 'agent', name: 'Claude Code' }, action, input)
    webContents.send = send
    if (!outcome.ok) throw new Error(outcome.reason)
  }, [action, input, unheard] as const)
/** The Actions done so far, newest first. */
const actions = () =>
  app.evaluate(async () => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    return (await core.activity()).flatMap((entry) => entry.actions)
  })
const groupNames = () => page.locator('.group').getByLabel('Group name').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value))

/** What the prototype left in its storage. The app must not touch it. */
const PROTOTYPE = (() => {
  const state = prototypeState()
  const film = prototypeFilm()
  film.nodes[2]!.modelId = 'seedance_2_0' // a real one, or its Ports would not be known
  film.results = film.results.map((result) => ({ ...result, src: result.src && prototypeExample().results[0]!.src }))
  state.groups.push({ id: 'mine', name: 'Made in the prototype', modelIds: [], aspectRatio: null })
  return stored({ ...state, projects: [...state.projects, film], projectId: film.id })
})()
const prototypeStorage = () => page.evaluate(() => localStorage.getItem('higgsflow-prototype'))
const project = (name: string) => page.locator('.projects .row').filter({ hasText: name })
/** Clicks an empty part of the Board, which takes the cursor out of a field and selects nothing. */
const clickBoard = () => page.locator('.react-flow__pane').click({ position: { x: 20, y: 500 } })

beforeAll(async () => {
  profile = await mkdtemp(join(tmpdir(), 'higgsflow-test-'))
  await launch()
  expect(await prototypeStorage()).toBeNull()
}, 60_000)

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') await shot(`failed: ${task.name}`)
})

afterAll(async () => {
  await app?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
}, 30_000)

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
  await group.getByRole('button', { name: 'Choose models' }).click()
  const dialog = page.getByRole('dialog', { name: 'Models in Anime clips' })
  // The whole list is there to browse before anything is typed.
  expect(await dialog.getByRole('option').count()).toBeGreaterThan(5)
  await dialog.getByRole('button', { name: /^Video/ }).click()
  await shot('4-model-browser')
  await page.keyboard.type('kling v3')
  await dialog.getByRole('option').first().click()
  expect(await dialog.getByRole('option', { selected: true }).count()).toBe(1)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await group.getByText('Kling v3').waitFor()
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

it('shows what an Agent changes in the open window, also when a change was missed', async () => {
  await asAgent('create_model_group', { name: 'From an Agent' })
  await expect.poll(groupNames).toContain('From an Agent')
  await asAgent('create_model_group', { name: 'Missed' }, true)
  await asAgent('create_model_group', { name: 'After it' })
  await expect.poll(groupNames).toEqual([
    'Image gens', 'Anime image gens', 'Video gens', 'Music and voice', '3D', 'Anime clips', 'From an Agent', 'Missed', 'After it',
  ])
})

it('says why a model group cannot be without a name, and keeps the one it had', async () => {
  const field = page.locator('.group').last().getByLabel('Group name')
  await field.fill('')
  await field.blur()
  const notice = page.getByRole('alert').filter({ hasText: 'A Model group needs a name.' })
  await notice.waitFor()
  expect(await field.inputValue()).toBe('After it')
  await shot('5b-notice')
  await notice.getByTitle('Dismiss').click()
})

it('deletes a model group and prefers a format', async () => {
  await page.locator('.group').last().getByTitle('Delete group').click()
  await expect.poll(groupNames).not.toContain('After it')
  await page.locator('.group').last().getByLabel('Preferred format').selectOption('9:16')
  await expect.poll(() => page.locator('.group').last().getByLabel('Preferred format').inputValue()).toBe('9:16')
})

it('shows what is sent when texts are linked', async () => {
  const scene = card('Scene 1')
  await scene.getByText('From Scenario').waitFor()
  await scene.getByRole('button', { name: 'Show the full prompt' }).click()
  expect(await scene.locator('.passed pre').textContent()).toBe('Anna misses the tram.\n\nSlow camera push along the platform.')
})

it('puts a result straight into a port, by choosing it and by dragging it', async () => {
  const scene = card('Scene 1')
  await scene.getByTitle('Choose for first frame').click()
  await shot('7-asset-picker')
  await scene.getByRole('dialog').locator('.thumb').first().click()
  await scene.getByTitle(/^Remove .* from first frame/).waitFor()
  await card('Anna').locator('.result').first().dragTo(scene.locator('[data-port="end_image"]'))
  await scene.getByTitle('Remove Anna from last frame').waitFor()
  await shot('8-attached')
  await scene.getByTitle('Remove Anna from last frame').click()
  await scene.getByTitle('Remove Anna from last frame').waitFor({ state: 'detached' })
})

it('makes a node by dragging an asset to the board', async () => {
  const before = await page.locator('.react-flow__node').count()
  await page.getByRole('button', { name: /^Assets/ }).click()
  const panel = page.getByRole('complementary', { name: 'Assets' })
  await panel.locator('.result').first().dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 30, y: 30 } })
  await expect.poll(() => page.locator('.react-flow__node').count()).toBe(before + 1)
  // The new Node is selected from the moment it is there, and not the one selected before.
  await page.keyboard.press('Backspace')
  await expect.poll(() => page.locator('.react-flow__node').count()).toBe(before)
  await card('Scene 1').waitFor()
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
  await shot('13-new-project')
})

it('links two existing nodes by dragging between their dots, and unlinks with Backspace', async () => {
  await page.keyboard.press('Escape')
  await clickBoard()
  await page.locator('.react-flow__edge').click({ force: true })
  await page.keyboard.press('Backspace')
  await page.locator('.react-flow__edge').waitFor({ state: 'detached' })
  await drag(
    await centre(card('Text').locator('.react-flow__handle.source')),
    await centre(card('Image').locator('.react-flow__handle[data-handleid="prompt"]')),
  )
  await page.locator('.react-flow__edge').waitFor({ state: 'attached' })
})

it('works from the keyboard', async () => {
  await page.getByTitle('New project').click()
  await page.locator('.react-flow__pane').click({ position: { x: 200, y: 200 } })
  await page.keyboard.press('t')
  await page.locator('.react-flow__node textarea:focus').waitFor()
  await page.keyboard.type('A fox in snow')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+I')
  await card('Image').getByText('A fox in snow').waitFor()
  await card('Image').locator('textarea:focus').waitFor()
  await page.keyboard.type('close-up')
  await page.keyboard.press('ControlOrMeta+Enter')
  await card('Image').locator('.result.next').waitFor()
  await page.keyboard.press('Escape')
  await shot('9-keyboard')
  await page.keyboard.press('k')
  await card('Image').locator('.result.kept').waitFor()
  await page.keyboard.press('m')
  await card('Image').locator('.popover').waitFor()
  await shot('10-picker')
  await page.keyboard.press('Escape')
  await page.keyboard.press('g')
  await page.keyboard.press('a')
  await page.getByRole('complementary', { name: 'Assets' }).waitFor()
  await page.keyboard.press('g')
  await page.keyboard.press('a')
  await page.keyboard.press('ControlOrMeta+K')
  await page.getByRole('dialog', { name: 'Command menu' }).waitFor()
  await shot('11-commands')
  await page.keyboard.type('add video linked')
  await page.keyboard.press('Enter')
  await card('Video').getByTitle('Linked from Image').waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+Slash')
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor()
  await shot('12-shortcuts')
  await page.keyboard.press('Escape')
  // Back to the project of the steps before.
  await page.locator('.projects .row').nth(1).click()
  await card('Image').getByText('A quiet harbour').waitFor()
})

it('shows what an Agent does on the open Board, but not over a field being typed in', async () => {
  const nodes = page.locator('.react-flow__node')
  const text = card('Text').getByLabel('Text')
  const id = (await nodes.filter({ has: page.locator('input[value="Text"]') }).getAttribute('data-id'))!
  await text.fill('A quiet harbour at dawn')
  await card('Image').getByText('A quiet harbour at dawn').waitFor() // saved after a pause, with the cursor still in the field
  await text.press('End')
  await page.keyboard.type(', mist')
  await asAgent('write_text', { id, text: 'Written by an Agent' })
  await card('Image').getByText('Written by an Agent').waitFor()
  expect(await text.inputValue()).toBe('A quiet harbour at dawn, mist')
  // Leaving the field saves what the user typed, which now came last.
  await text.blur()
  await card('Image').getByText('A quiet harbour at dawn, mist').waitFor()
  await asAgent('write_text', { id, text: 'A quiet harbour' })
  await expect.poll(() => text.inputValue()).toBe('A quiet harbour')
  await asAgent('rename_node', { id, name: 'Harbour' })
  await card('Harbour').waitFor()
  await asAgent('rename_node', { id, name: 'Text' })
  await card('Text').waitFor()
})

it('keeps text in its field while it cannot be saved, says so on the Node, and tries again', async () => {
  const text = card('Text').getByLabel('Text')
  const failing = (fail: boolean) => app.evaluate(async (_electron, fail) => {
    const test = globalThis as unknown as { higgsflowCore: Promise<Core>; working?: Core['runTogether'] }
    const core = await test.higgsflowCore
    test.working ??= core.runTogether
    core.runTogether = fail ? async () => ({ ok: false, reason: 'The disk is full.' }) : test.working
  }, fail)
  await failing(true)
  await text.fill('A stormy harbour')
  await text.blur()
  await card('Text').getByText('The disk is full.').waitFor()
  expect(await text.inputValue()).toBe('A stormy harbour')
  expect(await card('Image').getByText('A stormy harbour').count()).toBe(0)
  await failing(false)
  await text.focus()
  await text.blur()
  await card('Image').getByText('A stormy harbour').waitFor()
  await expect.poll(() => page.getByText('The disk is full.').count()).toBe(0)
})

it('keeps a Node under the mouse when something else changes, and leaves it where it was put', async () => {
  const id = (await card('Text').getAttribute('data-id'))!
  const header = async () => { const box = (await card('Text').boundingBox())!; return { x: box.x + 5, y: box.y + 8 } }
  const from = await header()
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 60, from.y + 80, { steps: 5 })
  const during = await header()
  await asAgent('rename_node', { id, name: 'Moved' })
  await card('Moved').waitFor()
  await asAgent('rename_node', { id, name: 'Text' })
  await card('Text').waitFor()
  expect(await header()).toEqual(during)
  await page.mouse.up()
  // With the arrow keys too.
  await card('Text').focus()
  await page.keyboard.press('ArrowDown')
  const put = await header()
  expect(put.y).toBeGreaterThan(during.y)
  const places = async () => (await actions()).filter((name) => name === 'move_nodes').length
  await expect.poll(places).toBe(2)
  expect(await header()).toEqual(put)
})

it('puts a Result in its Project when another one is open', async () => {
  await card('Image').getByRole('button', { name: /Generate/ }).click()
  await card('Image').locator('.waiting').first().waitFor()
  await project('Example').click()
  await card('Scene 1').waitFor()
  const before = await page.locator('.result').count()
  await expect.poll(async () => (await actions())[0], { timeout: 10_000 }).toBe('receive_result')
  expect(await page.locator('.result').count()).toBe(before)
  await project('Untitled').first().click()
  await card('Image').locator('.result').waitFor()
  expect(await card('Image').locator('.waiting').count()).toBe(0)
})

it('copies a picture of the user into the Project, and shows files in Finder', async () => {
  // A real one, so that the window can draw it.
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const original = join(profile, 'My photo.png')
  await writeFile(original, picture)
  const drawn = () => card('Image').locator('.result.kept img').evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth))
  const before = (await drawn()).length
  await card('Image').locator('input[type="file"]').last().setInputFiles(original)
  await expect.poll(async () => (await drawn()).length).toBe(before + 1)
  await expect.poll(drawn).toContain(1)
  await rm(original)
  const folder = join(profile, 'HiggsFlow', 'Untitled project 2')
  expect(await readFile(join(folder, 'Image.png'))).toEqual(picture)

  const shown = () => app.evaluate(() => (globalThis as { shownInFinder?: string[] }).shownInFinder ?? [])
  const added = card('Image').locator('.result').filter({ has: page.locator('img[alt="My photo.png"]') })
  await added.hover()
  await shot('15-own-picture')
  await added.getByTitle('Show in Finder').click()
  await expect.poll(shown).toHaveLength(1)
  await page.getByTitle('Show project in Finder').click()
  await expect.poll(shown).toHaveLength(2)
  expect((await shown()).map((path) => path.split('/HiggsFlow/')[1])).toEqual(['Untitled project 2/Image.png', 'Untitled project 2'])
})

it('shows a file that was moved away as missing, until it is back', async () => {
  const [there, away] = [join(profile, 'HiggsFlow', 'Untitled project 2', 'Image.png'), join(profile, 'away.png')]
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await rename(there, away)
  await comeBack()
  const missing = card('Image').getByText('File is missing')
  await missing.waitFor()
  await shot('16-missing')
  await card('Image').locator('.result').filter({ has: page.locator('.missing') }).hover()
  await card('Image').locator('.result').filter({ has: page.locator('.missing') }).getByTitle('Show in Finder').click()
  await page.getByRole('alert').filter({ hasText: 'The file of this Result is missing' }).getByTitle('Dismiss').click()
  await rename(away, there)
  await comeBack()
  await missing.waitFor({ state: 'detached' })
  await card('Image').locator('img[alt="My photo.png"]').waitFor()
})

it('gives the window the files of Results and nothing else on the disk', async () => {
  const ask = (url: string, range?: string) => app.evaluate(async ({ net }, [url, range]) => {
    const response = await net.fetch(url!, range ? { headers: { range } } : {})
    return { status: response.status, type: response.headers.get('content-type'), part: response.headers.get('content-range'), body: Buffer.from(await response.arrayBuffer()).toString('latin1') }
  }, [url, range])
  const url = (await card('Image').locator('img[alt="My photo.png"]').getAttribute('src'))!
  const whole = await ask(url)
  expect(whole).toMatchObject({ status: 200, type: 'image/png', part: null })
  // A video is read in parts, so that it can be searched.
  expect(await ask(url, 'bytes=1-3')).toMatchObject({ status: 206, part: `bytes 1-3/${whole.body.length}`, body: 'PNG' })
  expect((await ask(url, 'bytes=-4')).body).toBe(whole.body.slice(-4))
  expect((await ask(url, 'bytes=9999-')).status).toBe(416)
  const base = url.slice(0, url.lastIndexOf('/'))
  for (const other of [`${base}/`, `${base}/gone`, `${base}/..%2F..%2Fdata`, `${base}/${encodeURIComponent('/etc/hosts')}`, `${base}/%`, 'higgsflow-media://etc/hosts']) {
    expect((await ask(other)).status, other).toBe(404)
  }
  // Nor may the page add a file the user did not choose.
  const outcome = await page.evaluate((nodeId) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.run(
    [{ action: 'add_picture', input: { nodeId, path: '/etc/hosts' } }],
  ), (await card('Image').getAttribute('data-id'))!)
  expect(outcome).toEqual({ ok: false, reason: 'Choose the file yourself, or drag it here.' })
})

it('does not start unseen with the folder of the user', async () => {
  const { HIGGSFLOW_FILES: _, ...env } = unseenEnv()
  for (const files of [{}, { HIGGSFLOW_FILES: join(homedir(), 'HiggsFlow') }]) {
    const start = spawn(electron as unknown as string, ['.'], { env: { ...env, ...files, HIGGSFLOW_USER_DATA: join(profile, 'other') }, stdio: ['ignore', 'ignore', 'pipe'] })
    const stop = setTimeout(() => start.kill('SIGKILL'), 15_000)
    let said = ''
    start.stderr.setEncoding('utf8').on('data', (text: string) => { said += text })
    const [code] = await once(start, 'close')
    clearTimeout(stop)
    expect(code).toBe(1)
    expect(said).toContain('HIGGSFLOW_UNSEEN needs HIGGSFLOW_FILES')
  }
}, 40_000)

it('deletes a Node with its Links as one Action', async () => {
  await card('Image').locator('header .dot').click()
  await page.keyboard.press('ControlOrMeta+d')
  await card('Image copy').waitFor()
  await expect.poll(() => page.locator('.react-flow__edge').count()).toBe(2)
  await page.keyboard.press('Backspace')
  await card('Image copy').waitFor({ state: 'detached' })
  await expect.poll(() => page.locator('.react-flow__edge').count()).toBe(1)
  expect((await actions())[0]).toBe('delete_nodes')
  expect(await page.getByRole('alert').count()).toBe(0)
})

it('undoes and redoes with the keyboard, and shows what changed', async () => {
  const nodes = page.locator('.react-flow__node')
  const edges = page.locator('.react-flow__edge')
  await page.keyboard.press('ControlOrMeta+z')
  await card('Image copy').waitFor()
  await expect.poll(() => edges.count()).toBe(2)
  await expect.poll(() => page.locator('.react-flow__node.selected').getByLabel('Node name').inputValue()).toBe('Image copy')
  await shot('13b-undone')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await card('Image copy').waitFor({ state: 'detached' })
  await expect.poll(() => edges.count()).toBe(1)
  // Both are named where commands are looked up.
  await page.keyboard.press('ControlOrMeta+z')
  await card('Image copy').waitFor()
  await page.keyboard.press('ControlOrMeta+K')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByText('Undo: duplicate Image').waitFor()
  await menu.getByText('Redo: delete Image copy').waitFor()
  await page.keyboard.type('undo')
  await shot('13c-undo-in-menu')
  await page.keyboard.press('Enter')
  await card('Image copy').waitFor({ state: 'detached' })
  await page.keyboard.press('Shift+Slash')
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByText('Redo: duplicate Image').waitFor()
  await shot('13d-undo-in-shortcuts')
  await page.keyboard.press('Escape')
  expect(await nodes.count()).toBe(2)

  // A change far away, made by an Agent: redoing it brings the Node into view, and so does undoing it again.
  const id = (await card('Image').getAttribute('data-id'))!
  const inView = async () => {
    const [box, area] = [(await card('Image').boundingBox())!, (await page.locator('.board').boundingBox())!]
    return box.x >= area.x && box.x + box.width <= area.x + area.width && box.y >= area.y && box.y + box.height <= area.y + area.height
  }
  await asAgent('move_nodes', { nodes: [{ id, x: 9000, y: 9000 }] })
  await expect.poll(inView).toBe(false)
  for (const keys of ['z', 'Shift+z', 'z']) {
    await page.keyboard.press(`ControlOrMeta+${keys}`)
    await expect.poll(async () => (await actions())[0]).toBe('move_nodes')
    await expect.poll(inView).toBe(true)
  }
  await page.keyboard.press('f')
  await page.waitForTimeout(300)
})

it('undoes typing in the field, and the whole of it after leaving', async () => {
  const text = card('Text').getByLabel('Text')
  const before = await text.inputValue()
  await text.press('End')
  await page.keyboard.type(' at night')
  await card('Image').getByText(`${before} at night`).waitFor() // saved after a pause
  await page.keyboard.type(', fog')
  await card('Image').getByText(`${before} at night, fog`).waitFor()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => text.inputValue()).not.toContain('fog')
  expect(await page.locator('.react-flow__node').count()).toBe(2)
  await page.keyboard.type(' again')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => text.inputValue()).toBe(before)
  await card('Image').getByText(before, { exact: true }).waitFor()
  // A list of values has nothing to type in, so the change just made in it is undone.
  const variants = card('Image').getByLabel('variants')
  await variants.selectOption('3')
  await variants.focus()
  await expect.poll(async () => (await actions())[0]).toBe('change_variants')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => variants.inputValue()).toBe('1')
  await variants.blur()
})

it('undoes changes to Model groups while their panel is open', async () => {
  const names = ['Image gens', 'Anime image gens', 'Video gens', 'Music and voice', '3D', 'Anime clips', 'From an Agent', 'Missed']
  await page.getByRole('button', { name: 'Model groups' }).click()
  await page.locator('.group').nth(1).getByTitle('Delete group').click()
  await expect.poll(groupNames).not.toContain('Anime image gens')
  const copies = card('Image copy')
  await page.getByRole('button', { name: 'Model groups' }).click()
  // It is out of sight, so the Board's own change is next.
  await card('Image').locator('header .dot').click()
  await page.keyboard.press('ControlOrMeta+d')
  await copies.waitFor()
  await page.keyboard.press('ControlOrMeta+z')
  await copies.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Model groups' }).click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(groupNames).toEqual(names)
  await page.getByRole('button', { name: 'Model groups' }).click()
})

it('remembers everything after a restart, also text typed just before quitting', async () => {
  await clickBoard()
  await card('Text').getByLabel('Text').fill('Typed at the last moment')
  await app.close()
  await launch()
  // The Project of the last steps is open, not the first one.
  await card('Image').getByText('Typed at the last moment').waitFor()
  expect(await page.getByLabel('Project name').inputValue()).toBe('Untitled project')
  await card('Image').locator('.result img').first().waitFor()
  await expect.poll(() => card('Image').locator('.result img').first().evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  // The whole Board is in view, also with the pictures, which arrive after it opened.
  const area = (await page.locator('.board').boundingBox())!
  await expect.poll(async () => { const box = (await card('Image').boundingBox())!; return box.y + box.height }).toBeLessThan(area.y + area.height)
  await shot('14-restarted')
  // What was done before the restart can still be undone.
  await clickBoard()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => card('Image').getByText('Typed at the last moment').count()).toBe(0)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await card('Image').getByText('Typed at the last moment').waitFor()

  await page.getByRole('button', { name: 'Model groups' }).click()
  await expect.poll(groupNames).toEqual([
    'Image gens', 'Anime image gens', 'Video gens', 'Music and voice', '3D', 'Anime clips', 'From an Agent', 'Missed',
  ])
  const last = page.locator('.group').last()
  expect(await last.getByLabel('Preferred format').inputValue()).toBe('9:16')
  await page.locator('.group').nth(5).getByText('Kling v3').waitFor()

  await project('Example').click()
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 5)
  const scene = card('Scene 1')
  await scene.getByText('From Scenario').waitFor()
  await scene.getByText('Anna misses the tram.').waitFor()
  await scene.getByTitle(/^Remove .* from first frame/).waitFor()
  await scene.locator('.result').waitFor()
  expect(await card('Max').locator('.result.kept').count()).toBe(1)

  await last.getByLabel('Group name').fill('Named while quitting')
  await app.close()
  await launch()
  await card('Scene 1').waitFor()
  await page.getByRole('button', { name: 'Model groups' }).click()
  await expect.poll(groupNames).toContain('Named while quitting')
}, 90_000)

it('brings in what was made in the prototype, once', async () => {
  const names = () => page.locator('.projects .row').allTextContents()
  const before = await names()
  const keep = (text: string) => page.evaluate((text) => localStorage.setItem('higgsflow-prototype', text), text)
  // The window hands over what is stored each time it opens.
  const reopen = async () => { await page.reload(); await opened() }
  await keep('{}')
  await reopen()
  const failure = () => page.getByRole('alert').filter({ hasText: 'What you made in the prototype could not be brought' })
  await failure().waitFor()
  await shot('17-not-imported')

  await keep(PROTOTYPE)
  await reopen()
  expect(await names()).toEqual([...before, 'Harbour'])
  expect(await failure().count()).toBe(0)
  await project('Harbour').click()
  await card('Shot').getByTitle('Remove photo.jpg from image references').waitFor()
  await card('Boat').getByText('Fog over the water').waitFor()
  await expect.poll(() => card('Boat').locator('.result img').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await shot('18-imported')
  await page.getByRole('button', { name: 'Model groups' }).click()
  await expect.poll(groupNames).toContain('Made in the prototype')

  await page.locator('.group').last().getByTitle('Delete group').click()
  await expect.poll(groupNames).not.toContain('Made in the prototype')
  await reopen()
  expect(await names()).toEqual([...before, 'Harbour'])
  await page.getByRole('button', { name: 'Model groups' }).click()
  await expect.poll(groupNames).toContain('From an Agent')
  expect(await groupNames()).not.toContain('Made in the prototype')
  expect(await prototypeStorage()).toBe(PROTOTYPE)
  // Back to the project of the steps before.
  await project('Example').click()
  await card('Scene 1').waitFor()
}, 90_000)

it('shows a Run as interrupted after quitting, how a Result was made, and the same Credits used', async () => {
  const id = '00000000-0000-4000-8000-000000000083'
  const used = async () => Number.parseFloat((await page.locator('.status').getByText(/credits? used/).textContent())!)
  await asAgent('add_node', { id, projectId: 'example', kind: 'video', name: 'Clip', x: 0, y: 800 })
  await asAgent('write_text', { id, text: 'A tram in the rain' })
  const clip = () => card('Clip') // of the window that is open now
  await clip().getByRole('button', { name: /Generate/ }).waitFor()
  const before = await used()
  const credits = Number.parseFloat((await clip().getByRole('button', { name: /Generate/ }).textContent())!.split('·')[1]!)
  await clip().getByRole('button', { name: /Generate/ }).click()
  await clip().locator('.waiting').waitFor()
  await app.close() // long before a fake video is ready
  await launch()
  await clip().getByText('Interrupted: HiggsFlow closed before the result arrived. You can generate again.').waitFor()
  expect(await clip().locator('.waiting').count()).toBe(0)
  expect(await used()).toBe(before + credits)
  await shot('15-interrupted')

  await clip().getByRole('button', { name: /Generate/ }).click()
  await clip().locator('.result').waitFor({ timeout: 10_000 })
  expect(await clip().getByText('Interrupted').count()).toBe(0)
  await app.close()
  await launch()
  await clip().locator('.result').waitFor()
  // Scene 1 was Outdated before, because its Model changed.
  expect(await card('Scene 1').getByText('Outdated').count()).toBe(1)
  expect(await clip().getByText('Outdated').count()).toBe(0)
  await clip().getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'Clip' })
  expect(await viewer.locator('.prompt').textContent()).toBe('A tram in the rain')
  const facts = await viewer.locator('.facts > div').allInnerTexts()
  expect(facts.map((fact) => fact.split(/\s/)[0])).toEqual(expect.arrayContaining(['model', 'duration', 'used']))
  expect(facts.at(-1)!.replace(/\s+/g, ' ')).toBe(`used ${credits} credits`)
  await shot('16-details')

  await viewer.getByRole('button', { name: 'Trash' }).click()
  await asAgent('delete_nodes', { ids: [id] })
  await clip().waitFor({ state: 'detached' })
  expect(await used()).toBe(before + 2 * credits)
}, 90_000)

it('exports a Project as one file and imports it as another one', async () => {
  // In place of the dialogs, which are windows of the Mac.
  const choose = (path?: string) => app.evaluate((_, path) => { (globalThis as { filesToChoose?: string[] }).filesToChoose = path ? [path] : [] }, path)
  const names = () => page.locator('.projects .row').allInnerTexts()
  const facts = async () => ({
    nodes: await page.locator('.react-flow__node').count(), links: await page.locator('.react-flow__edge').count(),
    results: await page.locator('.react-flow__node .result').count(), used: await page.locator('.status').getByText(/credits? used/).textContent(),
    outdated: await page.getByText('Outdated', { exact: true }).count(), name: await page.getByLabel('Project name').inputValue(),
  })
  const path = join(profile, 'Moved.higgsflow')
  const [before, original] = [await names(), await facts()]
  await choose() // the user changes their mind
  await page.getByTitle('Export project').click()
  await choose(path)
  await page.getByTitle('Export project').click()
  await page.getByRole('status').filter({ hasText: 'Exported as “Moved.higgsflow”.' }).waitFor()
  expect(await app.evaluate(() => (globalThis as { fileDialogs?: string[] }).fileDialogs)).toEqual(Array(2).fill('Export project: Example rainy city.higgsflow'))
  await shot('20-exported')

  await choose(path)
  await clickBoard()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('import')
  await page.keyboard.press('Enter')
  await expect.poll(names).toHaveLength(before.length + 1)
  await expect.poll(facts).toEqual(original)
  await page.locator('.projects .row').last().and(page.locator('.active')).waitFor()
  const drawn = () => page.locator('.react-flow__node .result img').evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth > 0))
  await expect.poll(async () => { const all = await drawn(); return all.length > 0 && all.every(Boolean) }).toBe(true)
  // The whole Board of the Project that opened is in view.
  const area = (await page.locator('.board').boundingBox())!
  await expect.poll(async () => {
    const boxes = await Promise.all((await page.locator('.react-flow__node').all()).map((each) => each.boundingBox()))
    return boxes.every((box) => box!.x >= area.x && box!.y >= area.y && box!.x + box!.width <= area.x + area.width && box!.y + box!.height <= area.y + area.height)
  }).toBe(true)
  await shot('21-project-imported')

  await writeFile(path, 'not a project')
  await choose(path)
  await page.getByTitle('Import project').click()
  await page.getByRole('alert').filter({ hasText: '“Moved.higgsflow”'.replace(/[“”]/g, '"') + ' is damaged or is not a HiggsFlow Project file. Nothing was imported.' }).waitFor()
  await shot('22-damaged')
  await page.getByTitle('Dismiss').click()
  expect(await names()).toHaveLength(before.length + 1)
  // The page cannot read or write a file the user did not choose.
  const outcome = await page.evaluate((path) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.run(
    [{ action: 'export_project', input: { id: 'example', path } }],
  ), join(profile, 'Other.higgsflow'))
  expect(outcome).toEqual({ ok: false, reason: 'Choose the file yourself, or drag it here.' })
}, 40_000)

it('deletes a Project after asking once, brings it back from its export, and goes on after the last one', async () => {
  const names = () => page.locator('.projects .row').allInnerTexts()
  const dialog = page.getByRole('dialog', { name: 'Delete project' })
  // Stands in for the Trash of the Mac.
  const trashed = async () => {
    const places = await readdir(join(profile, 'Trash')).catch(() => [])
    return Promise.all(places.map(async (place) => join(profile, 'Trash', place, (await readdir(join(profile, 'Trash', place)))[0]!)))
  }
  const before = await names()
  await clickBoard()
  await page.getByTitle('Delete project').click()
  await dialog.getByText('Its folder goes to the Trash of your Mac').waitFor()
  await shot('23-delete')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  expect(await names()).toEqual(before)

  const nodes = await page.locator('.react-flow__node').count()
  const text = card('Scenario').getByLabel('Text')
  await text.fill('Typed just before deleting')
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('delete project')
  await page.keyboard.press('Enter')
  await dialog.getByRole('button', { name: 'Delete project' }).click()
  await page.getByRole('status').filter({ hasText: 'is in the Trash of your Mac.' }).waitFor({ timeout: 15_000 })
  expect(await names()).toEqual(before.slice(0, -1))
  await page.locator('.projects .row').first().and(page.locator('.active')).waitFor()
  await card('Scene 1').waitFor()
  expect(await page.locator('.notice').count()).toBe(0)
  await shot('24-deleted')

  const [folder, ...others] = await trashed()
  expect(others).toEqual([])
  const file = (await readdir(folder!)).find((name) => name.endsWith('.higgsflow'))!
  await app.evaluate((_, path) => { (globalThis as { filesToChoose?: string[] }).filesToChoose = [path] }, join(folder!, file))
  await page.getByTitle('Import project').click()
  await expect.poll(names, { timeout: 15_000 }).toEqual(before)
  await expect.poll(() => page.locator('.react-flow__node').count()).toBe(nodes)
  await expect.poll(() => card('Scenario').getByLabel('Text').inputValue()).toBe('Typed just before deleting')

  for (let left = before.length; left; left--) {
    await page.getByTitle('Delete project').click()
    await dialog.getByRole('button', { name: 'Delete project' }).click()
    if (left > 1) await expect.poll(names, { timeout: 15_000 }).toHaveLength(left - 1)
  }
  await page.getByText('There is no project.').waitFor({ timeout: 15_000 })
  if (shots) await page.waitForTimeout(700) // it fades in
  await shot('25-no-project')
  expect(await trashed()).toHaveLength(before.length + 1)
  expect((await readdir(join(profile, 'HiggsFlow'))).filter((name) => !name.startsWith('.'))).toEqual([])

  // Not even the example is there after a restart.
  await app.close()
  app = await _electron.launch({ args: ['.'], env: unseenEnv() })
  page = await app.firstWindow()
  page.setDefaultTimeout(4000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.getByText('There is no project.').waitFor({ timeout: 30_000 })
  await page.getByRole('button', { name: 'New project' }).click()
  await page.getByRole('toolbar').getByRole('button', { name: 'Text' }).click()
  await card('Text').waitFor()

  // The steps after this one need a Project with pictures, also in the backup that the next start makes.
  await app.evaluate((_, path) => { (globalThis as { filesToChoose?: string[] }).filesToChoose = [path] }, join(folder!, file))
  await page.getByTitle('Import project').click()
  await card('Scene 1').waitFor({ timeout: 15_000 })
  await app.close()
  await launch()
}, 120_000)

it('refuses a damaged picture on the Node, leaves the file as it is, and takes a drawing', async () => {
  const anna = card('Anna')
  const input = anna.locator('input[type="file"]').last()
  const before = await anna.locator('.result').count()
  // Begins like a good one, which is all the core looks at.
  const whole = Buffer.from(await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(300, 300)
    const context = canvas.getContext('2d')!
    for (let x = 0; x < 300; x += 3) { context.fillStyle = `hsl(${x} 80% 50%)`; context.fillRect(x, x / 2, 40, 90) }
    return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())]
  }))
  for (const [name, content] of [
    ['Half.png', whole.subarray(0, whole.length / 2)], ['Header.png', whole.subarray(0, 8)], ['Broken.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect')],
  ] as const) {
    const path = join(profile, name)
    await writeFile(path, content)
    await input.setInputFiles(path)
    await expect.poll(() => anna.getByRole('alert').textContent()).toBe(`“${name}” is damaged or not a picture this app can show, so it was not added.`)
    expect(await readFile(path)).toEqual(content)
  }
  await shot('26-damaged-picture')
  expect(await anna.locator('.result').count()).toBe(before)
  for (const [name, content] of [
    ['Whole.png', whole], ['Drawing.svg', Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>')],
  ] as const) {
    await writeFile(join(profile, name), content)
    await input.setInputFiles(join(profile, name))
    await anna.locator(`img[alt="${name}"]`).waitFor()
  }
  expect(await anna.getByRole('alert').count()).toBe(0)
}, 30_000)

it('lets the user get to another Project, or delete it, when one cannot be drawn', async () => {
  const seen = errors.length
  const id = crypto.randomUUID()
  await asAgent('create_project', { id, name: 'Broken' })
  await asAgent('add_node', { projectId: id, kind: 'text', name: 'Style', x: 0, y: 0 })
  await project('Broken').waitFor()
  // Stands in for data that this version cannot draw.
  await app.evaluate(async (_, id) => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const { snapshot } = core
    core.snapshot = async () => {
      const all = await snapshot()
      const nodes = all.rows.nodes.map((node) => (node.projectId === id ? { ...node, text: null as unknown as string, name: { no: 'text' } as unknown as string } : node))
      return { ...all, rows: { ...all.rows, nodes } }
    }
  }, id)
  await page.reload()
  await opened()
  const sentence = page.getByRole('alert').filter({ hasText: '“Broken” cannot be shown. Nothing in it was changed, and your other projects still work.' })
  await project('Broken').click()
  await sentence.waitFor()
  // The same at the next start, because it was the last one open.
  await page.reload()
  await sentence.waitFor({ timeout: 30_000 })
  if (shots) await page.waitForTimeout(700) // it fades in
  await shot('27-not-drawn')
  await page.getByRole('button', { name: 'Try again' }).click()
  await sentence.waitFor()
  await page.locator('.projects .row').first().click()
  await page.locator('.react-flow__node').first().waitFor()

  await project('Broken').click()
  await page.getByRole('button', { name: 'Delete project' }).click()
  await page.getByRole('dialog', { name: 'Delete project' }).getByRole('button', { name: 'Delete project' }).click()
  await project('Broken').waitFor({ state: 'detached', timeout: 15_000 })
  await page.locator('.react-flow__node').first().waitFor()
  // The next steps need one with pictures.
  await project('Example').click()
  await card('Scene 1').waitFor()
  // Only what was made to happen here.
  expect(errors.splice(seen).length).toBeGreaterThan(0)
  await app.close()
  await launch()
}, 90_000)

const agentsDialog = () => page.getByRole('dialog', { name: 'Connect an agent' })
/** The connected Agents as the user reads them. */
const connected = () => agentsDialog().getByRole('listitem').allInnerTexts()
/** Connects an Agent on the open screen. Gives what the user has to paste. */
async function connect(program: string, name: string) {
  await agentsDialog().getByRole('button', { name: program, exact: true }).click()
  await agentsDialog().getByLabel('Name').fill(name)
  await agentsDialog().getByRole('button', { name: 'Connect', exact: true }).click()
  return agentsDialog().locator('pre').first().innerText()
}
/** The address and the secret in what is pasted into Claude Code. */
const entry = (command: string) => {
  const { url, headers } = JSON.parse(/'(.*)'/.exec(command)![1]!) as { url: string; headers: { Authorization: string } }
  return { address: url, secret: headers.Authorization.replace('Bearer ', '') }
}

it('lets the user connect an Agent, which then reads the open Board, and takes its access away again', async () => {
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await shot('17-connect-an-agent')
  const command = await connect('Claude Code', 'Claude at home')
  await agentsDialog().getByRole('button', { name: 'Copy' }).click()
  expect(await app.evaluate(() => (globalThis as { copied?: string[] }).copied)).toEqual([command])
  expect(await connected()).toEqual([expect.stringMatching(/Claude at home\s+not used yet/)])
  await shot('18-what-to-paste')

  const { address, secret } = entry(command)
  const agent = await enterAt(address, secret)
  const shownNames = await page.locator('.react-flow__node').getByLabel('Node name').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value))
  const { open } = await agent.read<{ open: { name: string } }>('list_projects')
  expect(open.name).toBe(await page.getByLabel('Project name').inputValue())
  const { nodes } = await agent.read<{ nodes: { name: string }[] }>('read_board')
  expect(nodes.map((node) => node.name).sort()).toEqual(shownNames.sort())
  await expect.poll(connected).toEqual([expect.stringMatching(/Claude at home\s+active just now/)])

  // The secret is shown once, and the first Agent does not notice that another one comes and goes.
  await agentsDialog().getByRole('button', { name: 'Done' }).click()
  expect(await page.content()).not.toContain(secret)
  const settings = await connect('Codex', 'Codex')
  expect(settings).toContain('[mcp_servers.higgsflow]')
  await shot('19-codex')
  await agentsDialog().getByTitle('Remove Codex').click()
  await expect.poll(connected).toHaveLength(1)
  expect(await agentsDialog().locator('pre').count()).toBe(0)
  expect(await status(address, secret)).toBe(200)
  await agentsDialog().getByTitle('Remove Claude at home').click()
  await expect.poll(connected).toEqual([])
  expect(await status(address, secret)).toBe(401)
  await page.keyboard.press('Escape')
  expect(await agentsDialog().count()).toBe(0)
}, 30_000)

it('says at the start that Agents cannot connect when their port is taken, and what to do', async () => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option', { name: 'Connect an agent' }).click()
  const { address, secret } = entry(await connect('Claude Code', 'Claude Code'))
  const { port } = new URL(address)
  await app.close()
  const other = createServer().listen(Number(port), '127.0.0.1')
  await once(other, 'listening')
  try {
    await launch()
    await page.getByRole('alert').filter({ hasText: 'No Agent can reach HiggsFlow now.' }).waitFor()
    await page.getByTitle('Dismiss').click()
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const problem = () => agentsDialog().getByRole('alert').innerText()
    expect(await problem()).toContain(`Port ${port} is used by another program`)
    await shot('20-port-taken')
    await agentsDialog().getByRole('button', { name: 'Try again' }).click()
    expect(await problem()).toContain(`Port ${port} is used by another program`)

    await agentsDialog().getByRole('button', { name: 'Use another port' }).click()
    await expect.poll(() => agentsDialog().getByRole('alert').count()).toBe(0)
    const next = entry(await connect('Claude Code', 'Claude Code'))
    expect(next.address).not.toBe(address)
    expect(await connected()).toEqual([expect.stringContaining('Claude Code'), expect.stringContaining('Claude Code 2')])
    // The first one only has to be told the new address.
    expect(await status(next.address, secret)).toBe(200)
    await page.keyboard.press('Escape')
  } finally {
    other.close()
  }
}, 60_000)

it('brings the open window forward when started again, and leaves the database to it', async () => {
  // Opening the database writes its lock file anew.
  const opened = async () => (await stat(join(profile, 'data', 'database', 'postmaster.pid'))).mtimeMs
  const before = await opened()
  // In Node the package is the path of the program, unlike what its types say.
  const second = spawn(electron as unknown as string, ['.'], { env: unseenEnv(), stdio: 'ignore' })
  const stop = setTimeout(() => second.kill('SIGKILL'), 20_000)
  const [code] = await once(second, 'exit')
  clearTimeout(stop)
  expect(code).toBe(0)
  const forward = () => app.evaluate(() => (globalThis as { timesBroughtForward?: number }).timesBroughtForward)
  await expect.poll(forward).toBe(1)
  expect(app.windows()).toHaveLength(1)
  expect(await opened()).toBe(before)
}, 30_000)

it('starts the CLI where the user shows it, and says when nothing is there any more', async () => {
  programs = join(profile, 'programs')
  await mkdir(programs)
  await app.close()
  await launch()
  // Of the window that is open now.
  const dialog = () => page.getByRole('dialog', { name: 'Installed programs' })
  const cli = () => dialog().getByRole('group', { name: 'Higgsfield’s CLI' })
  const open = async () => {
    await clickBoard()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('installed')
    await page.keyboard.press('Enter')
  }
  const choose = async (path: string) => {
    await app.evaluate((_, path) => { (globalThis as { filesToChoose?: string[] }).filesToChoose = [path] }, path)
    await cli().getByRole('button', { name: 'Choose…' }).click()
  }
  await page.locator('.status').getByText('Higgsfield CLI not available').waitFor()
  await open()
  await expect.poll(() => dialog().locator('.program small').allInnerTexts()).toEqual(Array(4).fill('Not found'))
  await shot('28-programs')

  const notes = join(profile, 'notes.txt')
  await writeFile(notes, 'not a program')
  await choose(notes)
  await dialog().getByRole('alert').filter({ hasText: '"notes.txt" is not a program that can be started, so nothing was changed.' }).waitFor()
  const chosen = join(profile, 'my-higgsfield')
  await writeFile(chosen, `#!/bin/sh\n[ "$2" = list ] && echo '[{"job_type":"made_up","display_name":"Made up","type":"image","params":[]}]'\n`)
  await chmod(chosen, 0o755)
  await choose(chosen)
  await cli().getByText(`${chosen} · chosen by you`).waitFor()
  expect(await dialog().getByRole('alert').count()).toBe(0)
  await page.locator('.status').getByText('models from Higgsfield').waitFor({ timeout: 10_000 })
  await shot('29-program-chosen')

  await app.close()
  await rename(chosen, join(programs, 'higgsfield'))
  await launch()
  await page.locator('.notice').getByText(`Higgsfield’s CLI is no longer at ${chosen}.`).waitFor()
  await shot('30-program-gone')
  await open()
  await cli().getByText(`Nothing is at ${chosen} any more.`).waitFor()
  await page.locator('.status').getByText('Higgsfield CLI not available').waitFor()
  await cli().getByRole('button', { name: 'Find it for me' }).click()
  await cli().getByText(join(programs, 'higgsfield')).waitFor()
  await page.locator('.status').getByText('models from Higgsfield').waitFor({ timeout: 10_000 })
  await rm(join(programs, 'higgsfield'))
  await dialog().getByRole('button', { name: 'Look again' }).click()
  await cli().getByText('Not found').waitFor()
  programs = undefined // from the next start on
}, 90_000)

it('keeps its data in the folder it was given', async () => {
  expect((await readdir(join(profile, 'data'))).sort()).toEqual(['agents.json', 'backups', 'database'])
})

it('asks before it restores a backup of damaged data', async () => {
  const data = join(profile, 'data')
  await app.close()
  await rm(join(data, 'database', 'global'), { recursive: true })
  await launch({ opens: false })
  const question = () => page.getByRole('alertdialog', { name: 'Restore a backup?' })
  // The newest backup is from the last start, a moment ago.
  const today = new Date().toLocaleDateString('en-GB', { dateStyle: 'full' })
  expect(await question().textContent()).toContain(`The newest backup that opens is from ${today}`)
  await shot('15-restore')
  expect((await readdir(data)).sort()).toEqual(['agents.json', 'backups', 'database'])
  // Leaving without an answer changes nothing.
  await app.close()
  await launch({ opens: false })
  expect((await readdir(data)).sort()).toEqual(['agents.json', 'backups', 'database'])

  await question().getByRole('button', { name: 'Restore this backup' }).click()
  await page.waitForSelector('.react-flow__node img', { timeout: 30_000 })
  // The backup does not hold the media, but they are still there.
  await expect.poll(() => page.locator('.react-flow__node img').evaluateAll((all) => all.every((img) => (img as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await page.getByRole('button', { name: 'Model groups' }).click()
  await expect.poll(groupNames).toContain('From an Agent')
  await page.getByTitle('New group').click()
  await expect.poll(groupNames).toHaveLength(9)
  expect((await readdir(data)).filter((name) => name.startsWith('database.damaged-'))).toHaveLength(1)
}, 120_000)

it('says so when no backup opens, and quits when asked', async () => {
  const data = join(profile, 'data')
  await app.close()
  await rm(join(data, 'database', 'global'), { recursive: true })
  for (const name of await readdir(join(data, 'backups'))) await rm(join(data, 'backups', name, 'global'), { recursive: true })
  await launch({ opens: false })
  const message = page.getByRole('alertdialog', { name: 'Your data is not open' })
  expect(await message.textContent()).toContain(`it has no backup that opens. Nothing was deleted. The data is in ${join(data, 'database')}.`)
  await shot('16-no-backup')
  const closed = app.waitForEvent('close')
  await message.getByRole('button', { name: 'Quit' }).click()
  await closed
}, 120_000)

it('logged no errors', () => expect(errors).toEqual([]))
