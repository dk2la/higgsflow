import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { beforeAll, expect, it, vi } from 'vitest'
import type { AskedAction } from '../../src/core/actions'
import type { HiggsflowApi } from '../../src/preload'
import { jobIs } from '../standIn'
import { againstRule } from '../standIn/failures'
import { boardShown, boardStill, cardOf, generateOn, newProfile, openApp, screenshot, type StandIn } from './open'

/** Makes speech and other sounds with the stand-in for Higgsfield's CLI. The steps share one window and depend on each other. */
let page: Page
let cli: StandIn
let projectId: string
const errors: string[] = []

const shot = (name: string) => screenshot(page, `generated sounds ${name}`)
const card = (name: string) => cardOf(page, name)
const alerts = (name: string) => card(name).getByRole('alert').getByRole('listitem').allTextContents()
const snapshot = () => page.evaluate(() => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.snapshot())
/** Does Actions as the user, for what these steps do not test. */
async function act(...asked: AskedAction[]) {
  const outcome = await page.evaluate((all) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.run(all), asked)
  if (!outcome.ok) throw new Error(outcome.reason)
}
async function add(kind: 'text' | 'image' | 'video' | 'audio', name: string, x: number, y: number, modelId?: string): Promise<string> {
  const id = crypto.randomUUID()
  await act({ action: 'add_node', input: { id, projectId, kind, name, x, y } }, ...(modelId ? [{ action: 'choose_model', input: { id, modelId } } as const] : []))
  await card(name).waitFor()
  return id
}
/** Shows the whole Board, with no Node selected. */
async function fit() {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await boardStill(page)
}
const costs = (credits: number) => cli.answer('generate cost', { json: { credits } })
/** What the last question for a price, or the last Job, was about. */
const lastOf = async (command: 'generate cost' | 'generate create') => (await cli.calls(command)).at(-1) ?? []
const valueOf = (args: string[], name: string) => args.find((_, index) => args[index - 1] === `--${name}`)

let scenario: string
let line: string

beforeAll(async () => {
  const made = await newProfile()
  cli = made.cli
  await copyFile(join(import.meta.dirname, '..', 'media', 'steps.m4a'), join(cli.files, 'line.m4a'))
  // Samples without anything that says what they are, as some Models offer.
  await writeFile(join(cli.files, 'bare.pcm'), Buffer.from(Int16Array.from({ length: 16_000 }, (_, at) => 9000 * Math.sin(at / 9)).buffer))
  await costs(0.15)
  ;({ page } = await openApp(made.profile, errors))
  await boardShown(page)
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  // Once it has its name, it is there.
  projectId = await vi.waitFor(async () => {
    const { id, name } = (await snapshot()).rows.projects.at(-1)!
    if (name !== 'Film') throw new Error('The Project is not there yet')
    return id
  }, { timeout: 10_000 })
})

it('shows what a Model that speaks needs, and what the linked text takes', async () => {
  scenario = await add('text', 'Scenario', 0, 0)
  line = await add('audio', 'Line', 420, 0, 'text2speech_v2')
  // A description would be read aloud.
  await card('Line').getByPlaceholder('What the voice says…').waitFor()
  await act({ action: 'write_text', input: { id: scenario, text: 'Hold the door! It is cold outside.' } }, { action: 'link', input: { from: scenario, to: line } })
  await card('Line').getByText('Set "voice" and "variant" first.').waitFor()
  await fit()
  await shot('1 what it needs')
  await card('Line').getByTitle('Choose voice').click()
  await card('Line').getByRole('option', { name: 'Alder' }).click()
  await card('Line').getByText('Set "variant" first.').waitFor()
  await card('Line').locator('label').filter({ hasText: /^variant(?!s)/ }).locator('select').selectOption('elevenlabs')
  await card('Line').getByRole('button', { name: 'Generate · 0.15 credits' }).waitFor()
  expect(valueOf(await lastOf('generate cost'), 'prompt')).toBe('Hold the door! It is cold outside.')
})

it('says how much too long a linked text is, and sends nothing of it', async () => {
  await cli.answer('generate cost', againstRule)
  await act({ action: 'write_text', input: { id: scenario, text: 'Hold the door! '.repeat(400) } })
  await expect.poll(() => alerts('Line')).toEqual([
    'The full text is 999 characters too long: it has 5,999, and 5,000 is the most Text to Speech V2 takes. Shorten it or change "variant".',
  ])
  await card('Line').getByRole('button', { name: 'Generate · ? credits' }).click()
  await fit()
  // In the words of the app only, which say by how much.
  expect(await card('Line').textContent()).not.toMatch(/Credits not known|exceeds/)
  await shot('2 too long')
  expect(await cli.calls('generate create')).toEqual([])
  // The price follows the text.
  await costs(1.5)
  await act({ action: 'write_text', input: { id: scenario, text: 'Hold the door! '.repeat(300) } })
  await card('Line').getByRole('button', { name: 'Generate · 1.5 credits' }).waitFor()
  // Nothing happened on this Node, but why it was refused is no longer so.
  await expect.poll(() => alerts('Line')).toEqual([])
  expect(valueOf(await lastOf('generate cost'), 'prompt')).toHaveLength(4499)
})

it('brings the sound with its shape and length, and plays it', async () => {
  await costs(0.15)
  await act({ action: 'write_text', input: { id: scenario, text: 'Hold the door!' } })
  await card('Line').getByRole('button', { name: 'Generate · 0.15 credits' }).waitFor()
  await cli.answer('generate get', jobIs('completed', 'https://example.com/line.m4a'))
  await generateOn(card('Line')).click()
  await card('Line').locator('.result').getByText('0:06').waitFor()
  const sent = await lastOf('generate create')
  expect(sent[2]).toBe('text2speech_v2')
  expect(valueOf(sent, 'prompt')).toBe('Hold the door!')
  await fit()
  await shot('3 the sound')
  await card('Line').locator('.result').getByTitle('Play').click()
  await expect.poll(() => page.locator('audio').evaluate((sound: HTMLAudioElement) => sound.currentTime)).toBeGreaterThan(0.1)
  await page.keyboard.press('Escape')
})

it('gives a kept sound to a video, which its price takes in', async () => {
  await card('Line').locator('.result').getByTitle('Keep').click()
  await expect.poll(async () => (await snapshot()).rows.results.at(-1)!.status).toBe('kept')
  const face = await add('image', 'Face', 0, 420, 'gpt_image_2_5')
  await cli.answer('generate get', jobIs('completed'))
  await act({ action: 'write_text', input: { id: face, text: 'Anna at the door' } })
  await generateOn(card('Face')).click()
  await card('Face').locator('.result').getByTitle('Keep').click()
  const clip = await add('video', 'Clip', 840, 0, 'seedance_2_0')
  await costs(30)
  await act(
    { action: 'write_text', input: { id: clip, text: 'She holds the door' } },
    { action: 'link', input: { from: line, to: clip } }, { action: 'link', input: { from: face, to: clip, port: 'image_references' } },
  )
  // An id that belongs to no file stands for each while only the price is asked for.
  await expect.poll(async () => valueOf(await lastOf('generate cost'), 'audio_references')).toBe('00000000-0000-4000-8000-000000000000')
  await card('Clip').getByRole('button', { name: 'Generate · 30 credits' }).waitFor()
  expect(await alerts('Clip')).toEqual([])
  expect(await cli.calls('upload')).toEqual([])
  await fit()
  await shot('4 in a video')
})

it('keeps a sound that nobody can play, because it is paid for', async () => {
  const music = await add('audio', 'Rain', 420, 760, 'sonilo_music')
  await costs(0.63)
  await act({ action: 'write_text', input: { id: music, text: 'Quiet rain' } })
  await card('Rain').getByText('Set "duration" first.').waitFor()
  await card('Rain').getByLabel('duration', { exact: true }).fill('10')
  await expect.poll(async () => valueOf(await lastOf('generate cost'), 'duration')).toBe('10')
  await cli.answer('generate get', jobIs('completed', 'https://example.com/bare.pcm'))
  await fit()
  await generateOn(card('Rain')).click()
  const made = card('Rain').locator('.result')
  await made.getByText('HiggsFlow cannot play this sound').waitFor()
  await made.getByRole('button', { name: 'Show in Finder' }).first().waitFor()
  expect(await made.getByTitle('Play').count()).toBe(0)
  await made.getByTitle('Keep').click()
  await act({ action: 'link', input: { from: music, to: (await snapshot()).rows.nodes.find(({ name }) => name === 'Clip')!.id } })
  await fit()
  await shot('5 bare samples')
})

it('logged no errors', () => expect(errors).toEqual([]))
