import { readdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { BEGINS, claudeStandIn, ENDS, recorded, writes } from '../standIn/claudeCode'
import { boardShown, newProfile, openApp, screenshot } from './open'
import { comeBack } from './steps'

/** Talks to a stand-in for Claude Code in the built app. The steps share one window, which is never shown, and depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let claude: Awaited<ReturnType<typeof claudeStandIn>>
const errors: string[] = []
/** Whatever the page asked for that is not a part of the app. */
const asked: string[] = []

const shot = (name: string) => screenshot(page, `chat ${name}`)
const chat = () => page.getByRole('complementary', { name: 'Chat' })
const field = () => chat().getByLabel('Message')
/** How much is hidden below what the user sees of the chat. */
const fromEnd = () => chat().locator('.scroll').evaluate(({ scrollHeight, scrollTop, clientHeight }) => scrollHeight - scrollTop - clientHeight)
const isWorking = () => chat().getByRole('status').filter({ hasText: 'Claude Code is working…' })
const say = async (text: string) => {
  // Until then a message is not sent, and its first words come before it is done.
  await isWorking().waitFor({ state: 'detached' })
  await field().fill(text)
  await page.keyboard.press('Enter')
}
const clickBoard = () => page.locator('.react-flow__pane').click({ position: { x: 20, y: 500 } })
const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  page.on('request', (request) => { if (!/^(file|blob|data|higgsflow-media):/.test(request.url())) asked.push(request.url()) })
  await boardShown(page)
}

beforeAll(async () => {
  const made = await newProfile()
  profile = made.profile
  claude = await claudeStandIn(made.cli.folder)
  await launch()
}, 90_000)

it('opens beside the Board, and says whose plan it uses and what goes to Anthropic', async () => {
  await clickBoard()
  await page.keyboard.press('g')
  await page.keyboard.press('c')
  await expect.poll(() => field().evaluate((element) => element === document.activeElement)).toBe(true)
  expect(await field().inputValue()).toBe('')
  const terms = () => chat().locator('footer').innerText()
  await expect.poll(terms).toContain('It uses your Claude plan, not your credits.')
  expect(await terms()).toContain('Your messages, the names of this project and of the nodes you select, and what the agent reads on your boards go to Anthropic, also pictures, frames of videos and views of 3D models.')
  await shot('1-empty')

  // The user signs in differently in Terminal, and comes back.
  await claude.isSignedIn({ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' })
  await comeBack(page)
  await expect.poll(terms).toContain('It does not use your Claude plan: Anthropic charges for each answer. It does not use your credits either.')
  await claude.isSignedIn('Something new')
  await comeBack(page)
  await expect.poll(terms).toContain('HiggsFlow cannot tell whether your Claude plan pays for the answers, or whether each is charged for. It does not use your credits.')
})

it('shows the answer while it is written, and leaves the Board and the next message to the user', async () => {
  await claude.plays(BEGINS, writes('A fox\n\nin the **sn'), { waitFor: 'more' }, writes('ow**.'), ENDS)
  await say('What could be\nin the picture?')
  await chat().getByText('A fox').waitFor()
  await isWorking().waitFor()
  await shot('2-working')

  const nodes = await page.locator('.react-flow__node').count()
  await page.getByRole('toolbar').getByRole('button', { name: 'Text' }).click()
  await expect.poll(() => page.locator('.react-flow__node').count()).toBe(nodes + 1)
  // The new Node is selected. In the chat this key must not generate it, or send what comes too early.
  await field().fill('And at night?')
  await page.keyboard.press('ControlOrMeta+Enter')
  expect(await field().inputValue()).toBe('And at night?')
  expect(await claude.starts()).toHaveLength(1)

  await claude.goOn('more')
  await isWorking().waitFor({ state: 'detached' })
  expect(await chat().locator('.markdown strong').innerText()).toBe('snow')
  expect(await chat().locator('.mine').innerText()).toBe('What could be\nin the picture?')
  await field().focus()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect.poll(async () => (await claude.starts()).map(({ message }) => message)).toEqual(['What could be\nin the picture?', 'And at night?'])
  await expect.poll(() => chat().locator('.markdown').count()).toBe(2)
  await isWorking().waitFor({ state: 'detached' })
  expect(await field().inputValue()).toBe('')

  const copied = await chat().locator('.markdown').first().evaluate((element) => { getSelection()!.selectAllChildren(element); return String(getSelection()) })
  expect(copied).toMatch(/^A fox\s+in the snow\.$/)
})

it('runs nothing that an Agent writes, loads nothing from elsewhere, and opens a link only after a press', async () => {
  const text = [
    '# Prompts', '1. a *red* fox', '2. `35mm`', '   - at night', '- [x] kept', '', '| Shot | Lens |', '|---|---|', '| wide | 24<br>mm |', '',
    '> quoted', '', '```', '<b>code</b>', '```', '', '<script>window.wasRun = 1</script>', '', '<img src="https://example.com/a.png" onerror="window.wasRun = 2">',
    '', '![a fox](https://example.com/b.png) [guide](https://example.com/guide) [bad](javascript:window.wasRun=3) [file](file:///etc/hosts)', '', 'https://example.com/plain',
  ].join('\n')
  await claude.plays(BEGINS, writes(text), ENDS)
  await say('Show me everything')
  const answer = chat().locator('.markdown').last()
  await answer.locator('table').waitFor()
  await isWorking().waitFor({ state: 'detached' })
  await shot('3-formatted')
  expect(await answer.locator('ol > li').count()).toBe(2)
  expect(await answer.locator('td').allInnerTexts()).toEqual(['wide', '24\nmm'])
  expect(await answer.locator('pre').innerText()).toBe('<b>code</b>')
  // As the text it is.
  expect(await answer.innerText()).toContain('<script>window.wasRun = 1</script>')
  expect(await answer.innerText()).toContain('<img src="https://example.com/a.png" onerror="window.wasRun = 2">')
  expect(await answer.locator('img, script, b, iframe').count()).toBe(0)
  expect(await answer.locator('a').allInnerTexts()).toEqual(['a fox', 'guide', 'https://example.com/plain'])

  const opened = () => app.evaluate(() => (globalThis as { openedLinks?: string[] }).openedLinks)
  expect(await opened()).toBeUndefined()
  await answer.getByText('guide').click()
  await answer.getByText('guide').press('Enter')
  await expect.poll(opened).toEqual(['https://example.com/guide', 'https://example.com/guide'])
  // Whatever the page asks for.
  await page.evaluate(() => { for (const link of ['file:///etc/hosts', 'javascript:1', 'x']) window.higgsflow.openLink(link) })
  await answer.locator('a').first().click()
  await expect.poll(opened).toHaveLength(3)
  expect(await page.evaluate(() => (window as { wasRun?: number }).wasRun)).toBeUndefined()
  expect(asked).toEqual([])
})

it('stops with one press, and goes on with something else', async () => {
  await claude.plays(BEGINS, writes('Once upon a time'), { waitFor: 'never' })
  await say('Tell me a long story')
  await chat().getByText('Once upon a time').waitFor()
  await chat().getByRole('button', { name: 'Stop' }).click()
  await chat().getByText('You stopped it.').waitFor()
  expect(isRunning((await claude.starts()).at(-1)!.pid)).toBe(false)
  await claude.plays(...recorded('answer'))
  await say('A short one')
  await chat().locator('.message').last().getByText('A fox').waitFor()
  await isWorking().waitFor({ state: 'detached' })
  await shot('4-stopped')
})

it('keeps the end in view, unless the user has scrolled up to read', async () => {
  const things = Array.from({ length: 40 }, (_, index) => `Thing ${index + 1}`).join('\n\n')
  await claude.plays(BEGINS, writes(things), { waitFor: 'reading' }, writes('\n\nBelow'), { waitFor: 'back' }, writes('\n\nThe end'), ENDS)
  await say('Tell me forty things')
  await chat().getByText('Thing 40').waitFor()
  const scroll = chat().locator('.scroll')
  await expect.poll(fromEnd).toBeLessThan(2)
  await field().evaluate((element) => {
    element.style.height = '300px'
    // One from a moment ago arrives only now, when there is less room already.
    element.closest('.panel')!.querySelector('.scroll')!.dispatchEvent(new Event('scroll'))
  })
  await expect.poll(fromEnd).toBeLessThan(2)

  await scroll.evaluate((element) => { element.scrollTop = 0 })
  await claude.goOn('reading')
  await chat().getByText('Below').waitFor()
  expect(await scroll.evaluate((element) => element.scrollTop)).toBe(0)
  await scroll.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await claude.goOn('back')
  await chat().getByText('The end').waitFor()
  await isWorking().waitFor({ state: 'detached' })
  await expect.poll(fromEnd).toBeLessThan(2)
  await field().evaluate((element) => { element.style.height = '' })
})

it('says what to do when it fails, and sends the message again', async () => {
  const last = () => chat().locator('.message').last()
  await claude.plays(...recorded('signed-out'), { exit: 1 })
  await say('Another one')
  await last().getByRole('alert').filter({ hasText: 'Claude Code is not signed in. Open Terminal, enter “claude auth login” and sign in there.' }).waitFor()
  await shot('5-signed-out')

  const ends = new Date()
  ends.setHours(23, 59, 0, 0)
  const LIMIT = "You've hit your session limit · resets 11:59pm"
  await claude.plays(
    BEGINS, { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: ends.getTime() / 1000 } },
    { type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: LIMIT }] } }, { ...ENDS, is_error: true, result: LIMIT }, { exit: 1 },
  )
  await last().getByRole('button', { name: 'Send again' }).click()
  await last().getByRole('alert').filter({ hasText: 'Your Claude plan has reached its limit. You can send your message again when it ends. That is at 23:59.' }).waitFor()
  await shot('6-limit')

  await claude.plays(...recorded('answer'))
  await last().getByRole('button', { name: 'Send again' }).click()
  await last().getByText('A fox').waitFor()
  expect(await last().locator('.mine').innerText()).toBe('Another one')
  expect(await chat().getByRole('button', { name: 'Send again' }).count()).toBe(0)
})

it('stays usable beside a Result shown large', async () => {
  await page.locator('.react-flow__node .result .open').first().click()
  const viewer = page.locator('.viewer')
  await viewer.waitFor()
  await field().click()
  // Alone, these would play it, keep or trash it, and show another variant.
  await page.keyboard.type('k x,l')
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => field().inputValue()).toBe('k x,l')
  expect(await viewer.count()).toBe(1)
  expect(await viewer.locator('.variants').innerText()).toContain('1 of 2')
  await shot('7-beside-a-result')
  await page.keyboard.press('Escape')
  await expect.poll(() => field().evaluate((element) => element === document.activeElement)).toBe(false)
  expect(await viewer.count()).toBe(1)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  await field().fill('')
})

it('tells how to install Claude Code when it is not there, and notices when it is', async () => {
  await field().fill('Kept while it is away')
  await rename(claude.file, `${claude.file} away`)
  await page.keyboard.press('Enter')
  await chat().getByRole('alert').filter({ hasText: 'Claude Code was not found on this Mac.' }).waitFor()
  await chat().getByTitle('Close').click()
  await page.getByRole('button', { name: 'Chat' }).click()
  await chat().getByText('curl -fsSL https://claude.ai/install.sh | bash').waitFor()
  await expect.poll(fromEnd).toBeLessThan(2)
  await shot('8-not-installed')
  expect(await field().count()).toBe(0)
  await rename(`${claude.file} away`, claude.file)
  await comeBack(page)
  await field().waitFor()
  await chat().getByRole('button', { name: 'Send again' }).click()
  await chat().locator('.message').last().getByText('A fox').waitFor()
})

it('ends the Agent when the app quits, and does not go on by itself afterwards', async () => {
  await claude.plays(BEGINS, writes('Never to be fini'), { waitFor: 'never' })
  await say('Take your time')
  await chat().getByText('Never to be fini').waitFor()
  const starts = await claude.starts()
  await app.close()
  expect(isRunning(starts.at(-1)!.pid)).toBe(false)
  expect(await readdir(join(profile, 'chat'))).toEqual([])
  await launch()
  await page.getByRole('button', { name: 'Chat' }).click()
  await field().waitFor()
  expect(await isWorking().count()).toBe(0)
  // Whatever went on by itself would have been started before this.
  await claude.plays(BEGINS, writes('Here I am.'), ENDS)
  await say('Are you there?')
  await chat().getByText('Here I am.').waitFor()
  expect((await claude.starts()).slice(starts.length).map(({ message }) => message)).toEqual(['Are you there?'])
})

it('logged no errors', () => expect(errors).toEqual([]))
