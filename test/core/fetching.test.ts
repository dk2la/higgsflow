import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { CoreOptions } from '../../src/core'
import { emptyFolder, newDataFolder, newProject, openTestCore, PNG, testGenerator } from './helper'

// The pauses between two tries grow up to minutes. Here none is longer than a moment.
vi.mock('node:timers/promises', async (original) => {
  const timers = await original<typeof import('node:timers/promises')>()
  return { ...timers, setTimeout: (ms: number, ...rest: []) => timers.setTimeout(Math.min(ms, 5), ...rest) }
})
beforeEach(() => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  return () => logged.mockRestore()
})

const FOX = 'https://example.com/fox.webp?key=secret'
const picture = Buffer.concat([PNG, Buffer.from('fox')])

/** A Node whose picture is on the web. `web` gives what is found there at each try. */
async function published(web: (address: string, init: RequestInit) => Promise<Response>, options: CoreOptions = {}) {
  const fake = testGenerator()
  const folder = await newDataFolder()
  const asked: string[] = []
  const fetch: CoreOptions['fetch'] = (address, init) => { asked.push(address); return web(address, init) }
  const open = () => openTestCore(folder, { generator: fake.generator, fetch, ...options })
  const core = await open()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  return { fake, core, film, anna, asked, open, files: join(folder, 'files'), job: async () => (await core.snapshot()).rows.jobs[0]! }
}

it('saves the picture under the name of its Node, with the ending that fits what is in it', async () => {
  let sentWith: RequestInit = {}
  const { fake, core, film, anna, files, asked } = await published(async (_address, init) => { sentWith = init; return new Response(picture) })
  await film.generate(anna)
  await fake.finishAt('Anna', FOX)
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  const [result] = (await film.board()).results
  expect(result).toMatchObject({ file: 'Anna.png', kind: 'image', practice: false })
  expect(await readFile(join(files, 'Film', 'Anna.png'))).toEqual(picture)
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
  expect(asked).toEqual([FOX])
  expect(sentWith).toMatchObject({ redirect: 'error', credentials: 'omit' })
  // Whoever has the address could open the picture.
  expect(JSON.stringify([await core.snapshot(), await core.activity()])).not.toContain('example.com')
})

it('fetches a file again when that failed, without generating again, and says why it is not there', async () => {
  const cut = () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(PNG)); controller.error(new Error('The connection was lost')) },
  }))
  const web = [() => Promise.reject(new Error('No connection')), async () => cut(), async () => new Response(null, { status: 503 }), async () => new Response(picture)]
  const { fake, film, anna, files, asked, job } = await published(() => web.shift()!())
  await film.generate(anna)
  for (let tries = 1; tries <= 3; tries++) {
    await fake.finishAt('Anna', FOX)
    await expect.poll(() => fake.followed).toHaveLength(tries + 1)
    await expect.poll(async () => (await job()).reason).toBe('The file could not be fetched from Higgsfield.')
    expect((await job()).state).toBe('accepted')
    expect(await readdir(join(files, '.unfinished'))).toEqual([])
  }
  // It may have another address by now.
  await fake.finishAt('Anna', 'https://example.com/other.png')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  expect(await job()).toMatchObject({ state: 'arrived', reason: null })
  expect(asked.at(-1)).toBe('https://example.com/other.png')
  expect(fake.sent).toHaveLength(1)
  expect(new Set(fake.followed.map((each) => each.job))).toEqual(new Set(['job-1']))
})

it.each<[string, string, () => Response, string]>([
  ['is not safe', 'http://example.com/fox.png', () => new Response(picture), 'Higgsfield gave an address for the file that is not safe, so it was not fetched.'],
  ['is on the disk of the user', 'file:///etc/hosts', () => new Response(picture), 'Higgsfield gave an address for the file that is not safe, so it was not fetched.'],
  ['is a page', FOX, () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'image/png' } }), 'What Higgsfield handed out is no picture this app can open.'],
  ['is a sound', FOX, () => new Response('ID3 a sound'), 'What Higgsfield handed out is no picture this app can open.'],
  ['is gone', FOX, () => new Response(null, { status: 404 }), 'Higgsfield did not hand out the file.'],
])('gives up after some tries on a file that %s, and leaves nothing behind', async (_what, address, answer, says) => {
  const { fake, core, film, anna, files, job } = await published(async () => answer())
  await film.generate(anna)
  for (let tries = 0; tries < 10; tries++) await fake.finishAt('Anna', address)
  await expect.poll(job).toMatchObject({ state: 'failed', reason: `${says} You find the result on Higgsfield’s site.` })
  expect(await film.results()).toEqual([])
  expect(await readdir(join(files, '.unfinished')).catch(() => [])).toEqual([])
  // The Node is free again.
  await expect.poll(async () => (await core.snapshot()).rows.runs[0]!.state).toBe('failed')
  expect(fake.sent).toHaveLength(1)
})

it('waits for room on the disk, also when the file says too late how large it is', async () => {
  const filesFolder = await emptyFolder()
  let free = 1e12
  const large = async () => new Response(picture, { headers: { 'content-length': String(50e6) } })
  const web = [large, async () => new Response(picture)]
  const { fake, film, anna, job } = await published(() => web.shift()!(), { filesFolder, freeSpace: async (path) => (path === filesFolder ? free : 1e12) })
  await film.generate(anna)
  await expect.poll(() => fake.followed).toHaveLength(1)
  free = 100e6
  await fake.finishAt('Anna', FOX)
  await expect.poll(async () => (await job()).reason).toMatch(/^There is not enough space on the disk\. Free \d+ MB and try again\.$/)
  free = 1e12
  await fake.finishAt('Anna', FOX)
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
})

it('keeps a picture that was fetched until it can be saved', async () => {
  let free = 1e12
  const filesFolder = await emptyFolder()
  const { fake, film, anna, asked, core } = await published(async () => { free = 0; return new Response(picture) }, {
    filesFolder, freeSpace: async (path) => (path === filesFolder ? 1e12 : free),
  })
  await film.generate(anna)
  await fake.finishAt('Anna', FOX)
  await expect.poll(() => vi.mocked(console.error).mock.calls.map(([message]) => message as unknown)).toContain('What became of a Job was not saved. It is tried again')
  expect((await core.snapshot()).rows.runs).toMatchObject([{ state: 'running' }])
  free = 1e12
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  const { file } = (await film.board()).results[0]!
  expect((await stat(join(filesFolder, 'Film', file!))).size).toBe(picture.length)
  expect(await readdir(join(filesFolder, '.unfinished'))).toEqual([])
  expect([asked.length, fake.sent.length]).toEqual([1, 1])
})

it('fetches it after the next start when the app quits in between', async () => {
  let hangs = true
  const { fake, core, film, anna, open, files } = await published((_address, { signal }) => (hangs
    ? new Promise((_resolve, reject) => { signal!.addEventListener('abort', () => reject(new Error('Aborted'))) })
    : Promise.resolve(new Response(picture))))
  await film.generate(anna)
  await fake.finishAt('Anna', FOX)
  await vi.waitFor(() => expect(fake.followed).toHaveLength(1))
  await core.close()
  hangs = false
  const again = await open()
  await fake.finishAt('Anna', FOX)
  await expect.poll(() => film.results(again)).toEqual(['Anna: new'])
  expect(await readFile(join(files, 'Film', 'Anna.png'))).toEqual(picture)
  expect(fake.sent).toHaveLength(1)
})
