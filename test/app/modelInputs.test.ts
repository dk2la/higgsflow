import type { Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { AskedAction } from '../../src/core/actions'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'
import { doInWindow, fitBoard, newProject } from './steps'

/** Looks at what a Node says about what its Model takes, needs and refuses. Each step leaves an empty Board. */
let page: Page
let projectId: string
const errors: string[] = []

const card = (name: string) => cardOf(page, name)
const shot = (name: string) => screenshot(page, `model inputs ${name}`)
const alerts = (name: string) => card(name).getByRole('alert').getByRole('listitem').allTextContents()

const act = (...asked: AskedAction[]) => doInWindow(page, asked)
/** Adds a Node for this Model. Returns its id. */
async function add(kind: 'image' | 'video' | 'audio', name: string, modelId: string, x: number): Promise<string> {
  const id = crypto.randomUUID()
  await act({ action: 'add_node', input: { id, projectId, kind, name, x, y: 0 } })
  await act({ action: 'choose_model', input: { id, modelId } })
  await card(name).getByRole('button', { name: /Generate/ }).waitFor()
  return id
}
const fit = () => fitBoard(page)

beforeAll(async () => {
  const { profile } = await newProfile()
  ;({ page } = await openApp(profile, errors))
  await boardShown(page)
  projectId = await newProject(page, 'Film')
}, 90_000)

it('shows what a Model needs on the Node, and at once what it does not take together', async () => {
  const music = await add('audio', 'Music', 'sonilo_music', 0)
  await fit()
  // Said quietly, because the user has only just begun.
  await card('Music').getByRole('button', { name: 'Generate · ? credits' }).waitFor()
  await card('Music').getByText('Set "duration" first.').waitFor()
  expect(await card('Music').locator('.node.failed').count()).toBe(0)
  await card('Music').getByLabel('Prompt').fill('Quiet piano')
  await card('Music').getByRole('button', { name: /Generate/ }).click()
  await expect.poll(() => alerts('Music')).toEqual(['Set "duration" first.'])
  await shot('1 needed setting')
  await card('Music').getByLabel('duration', { exact: true }).fill('10')
  await card('Music').getByText('Set "duration" first.').waitFor({ state: 'detached' })

  const talk = await add('video', 'Talk', 'seedance_2_0', 400)
  expect(await alerts('Talk')).toEqual([])
  // Nothing is generated for it yet, and need not be.
  await act({ action: 'link', input: { from: music, to: talk } })
  await card('Talk').getByText('Add a picture to "image references", add a picture to "first frame" or empty "audio references".').waitFor()
  await card('Talk').locator('.node.failed').waitFor()
  await fit()
  await shot('2 not together')
  await act({ action: 'delete_nodes', input: { ids: [music, talk] } })
})

it('lets the mode follow the Links until the user chooses one, and go back to that', async () => {
  const face = await add('image', 'Face', 'gpt_image_2_5', 0)
  const clip = await add('video', 'Clip', 'seedance_2_5', 400)
  await fit()
  await card('Clip').getByRole('button', { name: 'More settings' }).click()
  await fit()
  const mode = card('Clip').locator('label').filter({ hasText: /^mode/ }).locator('select')
  const shown = () => mode.evaluate((field: HTMLSelectElement) => field.selectedOptions[0]!.textContent)
  expect(await shown()).toBe('Automatic: t2v')
  await act({ action: 'link', input: { from: face, to: clip } })
  await expect.poll(shown).toBe('Automatic: omni_reference')
  await mode.selectOption('t2v')
  await card('Clip').getByText('Empty "image references" or set "mode" to "omni_reference".').waitFor()
  await shot('3 mode of the user')
  await mode.selectOption('')
  await expect.poll(shown).toBe('Automatic: omni_reference')
  await expect.poll(() => alerts('Clip')).toEqual([])
  await act({ action: 'delete_nodes', input: { ids: [face, clip] } })
})

it('logged no errors', () => expect(errors).toEqual([]))
