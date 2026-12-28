import { chmod, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Refusal, Unclear, type FilesOfOrder, type Order } from '../../src/core'
import { higgsfieldCli } from '../../src/main/higgsfield'
import { ProgramMissing } from '../../src/main/programs'
import { emptyFolder } from '../core/helper'
import { jobIs, standIn, type Answer } from '../standIn'
import {
  longerThan, noNetwork, noNetworkElsewhere, noWorkspace, outOfRange, refusedWith, ruleBroken, serverBroken, signedOut, signedOutElsewhere, unknownModel, versionTooOld,
  workspaceGone,
} from '../standIn/failures'

/** How the app sends a Job and waits for its Result, on a stand-in for the CLI. */
async function connected(times: { timeToSend?: number; firstPause?: number; longestPause?: number } = {}) {
  const cli = await standIn(await emptyFolder())
  return { cli, higgsfield: higgsfieldCli(cli, undefined, undefined, times) }
}
/** Here no Job needs one. `uploading.test.ts` is about those that do. */
const NO_FILES: FilesOfOrder = new Map()

const JOB = '00000000-0000-4000-8000-00000000000a'
const OTHER = '00000000-0000-4000-8000-00000000000b'
const order = (settings: Record<string, unknown> = { prompt: 'a red fox' }, id = 'z_image'): Order =>
  ({ model: { id, name: 'Any', kind: 'image' }, settings, name: 'Anna' })

/** Whether a Job is failed or unclear after this answer, and what is said about it. */
async function outcomeOf(answer: Answer) {
  const { cli, higgsfield } = await connected({ timeToSend: 2000 })
  await cli.answer('generate create', answer)
  const error: unknown = await higgsfield.send(order(), NO_FILES).then(() => { throw new Error('It was taken') }, (reason: unknown) => reason)
  // Whatever the answer was: asking twice could cost twice.
  expect(await cli.calls('generate create')).toHaveLength(1)
  return { state: error instanceof Refusal ? 'failed' : 'unclear', says: (error as Error).message }
}

it('sends a Job with the values its price was asked for, and gives Higgsfield’s id for it', async () => {
  const { cli, higgsfield } = await connected()
  await cli.answer('generate create', { json: [JOB] })
  const settings = { prompt: '@anna walks', aspect_ratio: '1:1', quality: null, tags: [] }
  expect(await higgsfield.send(order(settings), NO_FILES)).toEqual({ id: JOB })
  await higgsfield.price(order(settings), async () => null)
  const [[, , ...sent], [, , ...priced]] = await cli.calls() as [string[], string[]]
  expect(sent).toEqual(['z_image', '--prompt', ' @anna walks', '--aspect_ratio', '1:1', '--json'])
  expect(priced).toEqual(sent)
})

it.each<[string, Answer]>([
  ['a list of ids, as its documentation says', { json: [JOB, OTHER] }],
  ['one id', { json: JOB }],
  ['an id that is not JSON', { stdout: `${JOB}\n` }],
  ['Jobs like those it lists', { json: [{ job_type: 'z_image', id: JOB, status: 'queued', params: { folder_id: OTHER } }] }],
  ['an object with ids', { json: { job_ids: [JOB] } }],
  ['an object with Jobs', { json: { workspace_id: OTHER, jobs: [{ id: JOB }] } }],
  // It names the Job, so it was taken, whatever went wrong afterwards.
  ['an id and an error', { json: [JOB], stderr: 'Error: Higgsfield API request failed.\n', exit: 3 }],
])('finds the id in %s', async (_what, answer) => {
  const { cli, higgsfield } = await connected()
  await cli.answer('generate create', answer)
  expect(await higgsfield.send(order(), NO_FILES)).toEqual({ id: JOB })
})

it.each<[string, Answer]>([
  ['no answer in time', { hangs: true }],
  ['half an answer', { json: [JOB], cutOff: true }],
  ['no words', {}],
  ['an answer without an id', { json: { ok: true } }],
  ['an id that is none', { json: ['queued'] }],
  ['an answer that is no JSON', { stdout: `Job ${JOB} submitted\n` }],
  // It may have been sent before the connection broke.
  ['a broken connection', noNetwork],
  ['a broken connection in other words', noNetworkElsewhere],
  ['a broken connection with the exit code of being signed out', signedOutElsewhere],
  ['a server that broke', serverBroken],
  ['a server that took too long', { exit: 3, stderr: 'Error: Higgsfield API error (HTTP 504). request failed with status 504 Gateway Timeout\n' }],
  ['a server that asks to wait for it', { exit: 3, stderr: 'Error: Higgsfield API error (HTTP 408). request failed with status 408 Request Timeout\n' }],
  ['a server error without a number', { exit: 3, stderr: 'Error: higgsfield: server error\n' }],
  ['a time limit of its own', { exit: 3, stderr: 'Error: higgsfield: timed out\n' }],
  ['an answer the CLI could not read', { exit: 3, stderr: 'Error: Failed to decode response. Body: <html></html>\n' }],
  ['an answer without a Job', { exit: 3, stderr: 'Error: Higgsfield API did not return a job id.\n' }],
  ['words nobody knows', { exit: 3, stderr: 'Error: Something else happened.\n' }],
  ['words nobody knows from the CLI itself', { exit: 4, stderr: 'Error: Something else happened.\n' }],
  ['an exit code nobody knows', { exit: 70, stderr: 'Error: Not authenticated.\n' }],
  ['a crash of the CLI', { exit: 2, stderr: 'panic: runtime error: invalid memory address\n' }],
])('does not know what became of the Job after %s', async (_what, answer) => {
  expect(await outcomeOf(answer)).toMatchObject({ state: 'unclear', says: expect.stringMatching(/\S/) })
})

it.each<[string, Answer, string]>([
  ['being signed out', signedOut, 'Signed out of Higgsfield.'],
  ['a sign-in that is over', { exit: 2, stderr: 'Error: Session expired.\nHint: Run: higgsfield auth login\n' }, 'Signed out of Higgsfield.'],
  ['no workspace', noWorkspace, 'No workspace chosen.'],
  ['a workspace that is gone', workspaceGone, 'No workspace chosen.'],
  ['a CLI that is too old', versionTooOld, 'Higgsfield’s CLI is too old.'],
  ['an unknown Model', unknownModel, 'No model with job_type "no_such_model".'],
  ['a missing value', { exit: 4, stderr: 'Error: Missing required params: prompt\n' }, 'Missing required params: prompt'],
  ['a value that is not in the list', { exit: 4, stderr: 'Error: Invalid values: aspect_ratio=7:3 (allowed: 1:1,4:3)\n' }, 'Invalid values: aspect_ratio=7:3 (allowed: 1:1,4:3)'],
  ['a value of the wrong type', { exit: 4, stderr: 'Error: Invalid types: duration should be integer, got string\n' }, 'Invalid types: duration should be integer, got string'],
  ['a value the Model does not have', { exit: 4, stderr: 'Error: Unknown params: nope\n' }, 'Unknown params: nope'],
  ['an unknown flag', { exit: 1, stderr: 'Error: unknown flag: --nope\n' }, 'unknown flag: --nope'],
  ['a value out of range', outOfRange, 'duration: Input should be less than or equal to 15'],
  ['a text that is too long', longerThan(5), 'The full text is 4 characters too long: it has 9, and 5 is the most Any takes.'],
  ['a wrong request', refusedWith(400, 'Bad Request'), 'Higgsfield API error (HTTP 400). request failed with status 400 Bad Request'],
  ['too few Credits', refusedWith(402, 'Payment Required'), 'You do not have enough credits for it, or your plan does not include it.'],
  ['too few Credits in other words', { exit: 3, stderr: 'Error: not_enough_credits\n' }, 'You do not have enough credits for it, or your plan does not include it.'],
  ['something that is not allowed', refusedWith(403, 'Forbidden'), 'Higgsfield API error (HTTP 403). request failed with status 403 Forbidden'],
  ['too many Jobs', refusedWith(429, 'Too Many Requests'), 'Higgsfield takes no more at the moment. Try again in a few minutes.'],
  ['too many Jobs in other words', { exit: 3, stderr: 'Error: higgsfield: rate limited\n' }, 'Higgsfield takes no more at the moment. Try again in a few minutes.'],
])('knows that nothing was made after %s', async (_what, answer, says) => {
  expect(await outcomeOf(answer)).toEqual({ state: 'failed', says })
})

it('knows that nothing was made when a rule of the Model is broken, in the words of its description', async () => {
  const { cli, higgsfield } = await connected()
  await cli.answer('generate create', ruleBroken)
  const failure = (modelId: string) => higgsfield.send(order({ prompt: 'fox' }, modelId), NO_FILES).catch((error: unknown) => error)
  const refused = await failure('seedance_2_0')
  expect(refused).toBeInstanceOf(Refusal)
  expect(refused).toMatchObject({ message: "mode 'fast' supports only 480p/720p; use mode 'std' for 1080p/4k" })
  // Another Model has no such rule, so nobody knows who said it, and when. The same goes when the rules cannot be read.
  expect(await failure('z_image')).toBeInstanceOf(Unclear)
  await cli.answer('model get seedance_2_0', noNetwork)
  expect(await failure('seedance_2_0')).toBeInstanceOf(Unclear)
  expect(await cli.calls('generate create')).toHaveLength(3)
})

it('repeats no address that Higgsfield names', async () => {
  const { says } = await outcomeOf({ exit: 3, stderr: 'Error: Post "https://example.com/jobs?for=anna": EOF\n' })
  expect(says).not.toContain('example.com')
  expect(says).toContain('EOF')
})

it('knows that nothing was made when the CLI could not be started', async () => {
  const missing = higgsfieldCli({ toStart: () => Promise.reject(new ProgramMissing('Higgsfield’s CLI was not found.', null)) })
  await expect(missing.send(order(), NO_FILES)).rejects.toEqual(new Refusal('Higgsfield’s CLI is missing.'))
  const file = join(await emptyFolder(), 'higgsfield')
  await writeFile(file, 'no program')
  await chmod(file, 0o600)
  const broken = higgsfieldCli({ toStart: async () => ({ file, env: process.env }) })
  await expect(broken.send(order(), NO_FILES)).rejects.toEqual(new Refusal('Higgsfield’s CLI is missing.'))
  // More than one program can be given.
  const { cli, higgsfield } = await connected()
  await expect(higgsfield.send(order({ prompt: 'fox '.repeat(2_000_000) }), NO_FILES)).rejects.toThrow(Refusal)
  expect(await cli.calls()).toEqual([])
})

it('does not even ask for what would send a file of the user, or a Model that is a flag', async () => {
  const { cli, higgsfield } = await connected()
  await expect(higgsfield.send(order({ prompt: 'fox', image_references: [OTHER] }), NO_FILES)).rejects.toThrow(new Refusal('A file it is to be made from is not on Higgsfield.'))
  await expect(higgsfield.send(order({ prompt: 'fox', style: import.meta.filename }), NO_FILES)).rejects.toThrow(/names a file on this Mac/)
  await expect(higgsfield.send(order({ prompt: 'fox' }, '--help'), NO_FILES)).rejects.toThrow(Refusal)
  expect(await cli.calls()).toEqual([])
})

/** Waits for the Result of a Job, on a stand-in that a test tells what became of it. */
async function followed(first: Answer) {
  const { cli, higgsfield } = await connected({ firstPause: 10, longestPause: 50 })
  const becomes = (answer: Answer) => cli.answer(`generate get ${JOB}`, answer)
  await becomes(first)
  const held: (string | null)[] = []
  const quit = new AbortController()
  const made = higgsfield.follow(JOB, order(), { signal: quit.signal, held: (reason) => { held.push(reason) } })
  made.catch(() => {})
  /** Whatever it says so far, it goes on. */
  const asksAgain = async () => {
    const before = (await cli.calls()).length
    await expect.poll(async () => (await cli.calls()).length, { timeout: 10_000 }).toBeGreaterThan(before + 1)
  }
  return { cli, made, held, quit, becomes, asksAgain }
}
const FOX = 'https://example.com/fox.png'

it('asks about a Job until its Result is there, and gives its address', async () => {
  const { cli, made, held, becomes, asksAgain } = await followed(jobIs('queued'))
  await asksAgain()
  // Whatever Higgsfield calls it: only an end that is known is one.
  await becomes(jobIs('polishing'))
  await asksAgain()
  await becomes(jobIs('completed', FOX))
  expect(await made).toEqual({ src: FOX, seed: 0 })
  expect(new Set((await cli.calls()).map((args) => args.join(' ')))).toEqual(new Set([`generate get ${JOB} --json`]))
  expect(new Set(held)).toEqual(new Set([null]))
})

it.each<[string, string]>([
  ['failed', 'Higgsfield could not make it, and does not say why.'],
  ['nsfw', 'Higgsfield refused the content. Change the text or the pictures: the same would be refused again.'],
  ['ip_detected', 'Higgsfield refused the content. Change the text or the pictures: the same would be refused again.'],
  ['canceled', 'Higgsfield stopped it before it was finished.'],
])('says what became of a Job that is %s', async (status, says) => {
  const { made } = await followed(jobIs(status))
  await expect(made).rejects.toEqual(new Refusal(says))
})

it('does not give up a Job that is paid for because of a problem, and says what it is', async () => {
  const { made, held, becomes, asksAgain } = await followed(noNetworkElsewhere)
  for (const [answer, says] of [
    [noNetworkElsewhere, 'No connection to Higgsfield.'],
    [signedOutElsewhere, 'Signed out of Higgsfield.'],
    [workspaceGone, 'No workspace chosen.'],
    [serverBroken, 'Higgsfield API error (HTTP 500). request failed with status 500 Internal Server Error'],
    [{ exit: 3, stderr: 'Error: Job not found\n' }, 'Higgsfield does not find it. It may belong to another account or workspace.'],
    [{ stdout: 'no JSON' }, 'Higgsfield’s CLI gave an answer that HiggsFlow does not understand.'],
    [jobIs('completed', null), 'Higgsfield has finished it, but does not say where it is.'],
    [jobIs('in_progress'), null],
  ] as const) {
    await becomes(answer)
    await asksAgain()
    expect(held.at(-1)).toBe(says)
  }
  await becomes(jobIs('completed', FOX))
  expect(await made).toMatchObject({ src: FOX })
})

it('stops asking when the app quits', async () => {
  const { cli, made, quit } = await followed({ hangs: true })
  await expect.poll(() => cli.calls()).toHaveLength(1)
  quit.abort()
  await expect(made).rejects.toThrow()
  await expect.poll(() => cli.running('generate get')).toBe(0)
  expect(await cli.calls()).toHaveLength(1)
})
