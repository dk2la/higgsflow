import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it, vi } from 'vitest'
import type { StandIn } from '../standIn/agents'
import { claudeCode } from '../standIn/claudeCode'
import { codex, item } from '../standIn/codexCli'
import { boardShown, newProfile, openApp, screenshot } from './open'

/** Chooses between stand-ins for Claude Code and Codex. The steps share one app and depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let programs: Record<'claude' | 'codex', StandIn>
const errors: string[] = []

// A step starts several programs, and the computer may be busy.
vi.setConfig({ testTimeout: 60_000 })
const shot = (name: string) => screenshot(page, `chat with codex ${name}`)
const chat = () => page.getByRole('complementary', { name: 'Chat' })
const field = () => chat().getByLabel('Message')
const choice = () => chat().getByRole('group', { name: 'Who answers' })
const chosen = () => choice().locator('[aria-pressed="true"]').innerText()
const terms = () => chat().locator('footer').innerText()
const last = () => chat().locator('.message').last()
const press = (name: string) => chat().getByRole('button', { name, exact: true }).click()
/** As when the user comes back from Terminal. */
const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const asked = async (id: 'claude' | 'codex') => (await programs[id].starts()).map(({ message, resumed }) => [message, resumed])
async function say(text: string) {
  await field().fill(text)
  await page.keyboard.press('Enter')
  await last().locator('.mine').filter({ hasText: text }).waitFor()
}

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
}

beforeAll(async () => {
  const made = await newProfile()
  profile = made.profile
  programs = { claude: await claudeCode.in(made.cli.folder), codex: await codex.in(made.cli.folder) }
  // Only one is there.
  await rename(programs.codex.file, `${programs.codex.file} away`)
  await launch()
}, 90_000)

it('offers a choice only when both are installed, and says before the first message what goes to whom', async () => {
  await field().waitFor()
  expect(await field().getAttribute('placeholder')).toBe('Ask Claude Code')
  expect(await choice().count()).toBe(0)

  await rename(`${programs.codex.file} away`, programs.codex.file)
  await comeBack()
  await choice().waitFor()
  expect(await choice().getByRole('button').allInnerTexts()).toEqual(['Claude Code', 'Codex'])
  expect(await chosen()).toBe('Claude Code')
  expect(await terms()).toContain('go to Anthropic')
  expect(await chat().getByText('AGENTS.md').count()).toBe(0)
  await choice().getByRole('button', { name: 'Codex' }).click()
  expect(await chosen()).toBe('Codex')
  expect(await field().getAttribute('placeholder')).toBe('Ask Codex')
  await expect.poll(terms).toContain('It uses your ChatGPT plan, not your credits.')
  expect(await terms()).toContain('Your messages, the names of this project and of the nodes you select, and what the agent reads on your boards go to OpenAI, also pictures, frames of videos and views of 3D models.')
  await chat().getByText('Codex does not say which tools it has, so HiggsFlow notices one of its own only when it is used, and stops it then.').waitFor()
  await chat().getByText('Codex also always reads your own instructions for it, the file AGENTS.md in its folder').waitFor()
  await shot('1-choice')
})

it('stays with the program a conversation began with, also after a restart, and suggests the last one', async () => {
  await programs.codex.plays(codex.begins(), ...codex.says('A **red** fox'), { waitFor: 'end' }, codex.ends)
  await say('An animal for the rain')
  await chat().getByText('Codex is working…').waitFor()
  await last().getByText('red', { exact: true }).waitFor()
  expect(await choice().count()).toBe(0)
  await programs.codex.goOn('end')
  await chat().getByRole('status').waitFor({ state: 'detached' })

  await press('New conversation')
  await choice().waitFor()
  expect(await chosen()).toBe('Codex')
  await choice().getByRole('button', { name: 'Claude Code' }).click()
  await say('A melody')
  await last().getByText('A fox').waitFor()
  await chat().getByRole('status').waitFor({ state: 'detached' })

  await app.close()
  await launch()
  await last().getByText('A fox').waitFor()
  expect(await field().getAttribute('placeholder')).toBe('Ask Claude Code')
  await press('Earlier conversations')
  const listed = chat().locator('.conversations button')
  await expect.poll(() => listed.count()).toBe(2)
  expect(await listed.first().innerText()).toMatch(/^A melody\s+Claude Code\s/)
  expect(await listed.last().innerText()).toMatch(/^An animal for the rain\s+Codex\s/)
  await shot('2-list')
  await listed.last().click()
  await last().getByText('red', { exact: true }).waitFor()
  expect(await field().getAttribute('placeholder')).toBe('Ask Codex')
  await say('A bit more')
  await expect.poll(() => asked('codex')).toEqual([['An animal for the rain', null], ['A bit more', codex.session]])
  expect(await asked('claude')).toEqual([['A melody', null]])
  await chat().getByRole('status').waitFor({ state: 'detached' })
})

it('starts a version it does not know only after the user allowed it, and stops one that uses a tool of its own', async () => {
  await programs.codex.isVersion('codex-cli 0.181.0\n')
  await say('Even more')
  await last().getByRole('alert').filter({ hasText: 'It may have new tools of its own, which HiggsFlow cannot switch off, so it was not started.' }).waitFor()
  await shot('3-unknown-version')
  expect(await asked('codex')).toHaveLength(2)
  await programs.codex.plays(codex.begins(), item('web_search', { query: 'a fox' }), { waitFor: 'never' })
  await press('Use Codex 0.181.0 all the same')
  await last().getByRole('alert').filter({ hasText: 'Codex used something of its own (web_search), which HiggsFlow does not allow, so it was stopped.' }).waitFor()
  expect(await chat().getByRole('button', { name: /all the same/ }).count()).toBe(0)
  await shot('4-stopped')

  await programs.codex.plays(...codex.answer)
  await press('Send again')
  await last().getByText('A fox').waitFor()
  await chat().getByText('HiggsFlow knows Codex 0.180.0, and this is 0.181.0. It is stopped when it uses a tool of its own.').waitFor()
})

it('says so when the program of a conversation is gone, and begins a new one with the other', async () => {
  await rm(programs.codex.file)
  await press('Close')
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await chat().getByText('This conversation is with Codex, which was not found on this Mac.').waitFor()
  await chat().getByText('curl -fsSL https://chatgpt.com/codex/install.sh | sh').waitFor()
  expect(await chat().getByText('claude.ai/install.sh').count()).toBe(0)
  // What was said stays.
  expect(await chat().locator('.mine').allInnerTexts()).toEqual(['An animal for the rain', 'A bit more', 'Even more'])
  expect(await field().count()).toBe(0)
  await shot('5-gone')
  await press('New conversation with Claude Code')
  await field().waitFor()
  expect(await field().getAttribute('placeholder')).toBe('Ask Claude Code')
  expect(await choice().count()).toBe(0)

  await rename(programs.claude.file, `${programs.claude.file} away`)
  await comeBack()
  await chat().getByText('The chat runs Claude Code or Codex, which were not found on this Mac.').waitFor()
  await chat().getByText('curl -fsSL https://claude.ai/install.sh | bash').waitFor()
  await chat().getByText('curl -fsSL https://chatgpt.com/codex/install.sh | sh').waitFor()
  await shot('6-none')
})

it('gave the programs nothing but an empty folder, and logged no errors', async () => {
  const starts = [...await programs.claude.starts(), ...await programs.codex.starts()]
  expect(starts.every(({ files }) => files.length === 0)).toBe(true)
  expect(new Set(starts.map(({ folder }) => folder)).size).toBe(1)
  expect(starts[0]!.folder.endsWith(join('chat'))).toBe(true)
  expect(errors).toEqual([])
})
