import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { errorFile } from '../../src/main/errorFile'
import { keepErrorNotes, noteError, type ErrorNote } from '../../src/shared/errorNotes'

// What developers see in the terminal holds everything, and is of no interest here.
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

/** Notes go into a file made for the test. */
async function newFile(now?: () => number) {
  const folder = await mkdtemp(join(tmpdir(), 'higgsflow-errors-'))
  const file = errorFile(join(folder, 'errors.txt'), 'HiggsFlow 1.2.3, macOS 27.0', now)
  keepErrorNotes([process.cwd()], file.add)
  onTestFinished(async () => {
    keepErrorNotes([], () => {})
    await rm(folder, { recursive: true, force: true })
  })
  return { folder, file, read: () => readFile(join(folder, 'errors.txt'), 'utf8') }
}

const failure = (work: () => unknown): Promise<unknown> => Promise.resolve().then(work).then(() => { throw new Error('It did not fail') }, (error: unknown) => error)

it('notes how a program failed, but not what it was given or what it said', async () => {
  const { read } = await newFile()
  const script = 'console.log("Signed in as anna@example.com"); console.error("Error: bad token tok-123\\n    at read (/opt/cli/index.js:1:2)"); process.exit(3)'
  const error = await failure(() => promisify(execFile)(process.execPath, ['-e', script, '--', '--prompt', 'Anna misses the tram']))
  // Otherwise this test would show nothing.
  expect(String(error)).toContain('Anna misses the tram')
  noteError('Higgsfield did not take a Job', error)

  const text = await read()
  expect(text).toContain('HiggsFlow 1.2.3, macOS 27.0\nHiggsfield did not take a Job\n  Error, code 3\n')
  for (const secret of ['Anna', 'tram', '--prompt', 'anna@example.com', 'tok-123', '/opt/cli', process.execPath]) expect(text).not.toContain(secret)
})

it('notes what kind of error it was, what caused it and where, without the texts in any of them', async () => {
  const { read } = await newFile()
  class NoAnswer extends Error {}
  const secret = 'Anna-4711'
  const missing = await failure(() => readFile(`/tmp/${secret}/Anna.png`))
  const notJson = await failure(() => JSON.parse(secret))
  const notStarted = await failure(() => promisify(execFile)(`/tmp/${secret}`, [secret]))
  // As the database says it.
  const refused = Object.assign(new Error(secret), { name: secret, code: '23505', detail: secret, where: secret, params: [secret] })
  noteError('First', new NoAnswer(secret, { cause: new Error(secret, { cause: missing }) }))
  noteError('Second', new AggregateError([notJson, refused], secret))
  noteError('Third', notStarted)
  // Anything can be thrown, and a program may have named the code.
  noteError('Fourth', secret)
  noteError('Fifth', { message: secret, stack: secret })
  noteError('Sixth', Object.assign(new Error(), { code: secret, syscall: secret, signal: secret }))
  noteError('Seventh', Object.assign(new DOMException(secret, 'AbortError'), { statusCode: 503, signal: 'SIGTERM' }))
  noteError('Eighth')
  // What a program said can look like a place in the app.
  noteError('Ninth', new Error(`${secret}\n    at Anna misses the tram (${process.cwd()}/src/main/index.ts:1:2)\n    at ${secret}:1:2`))

  const text = await read()
  expect(text).not.toContain('4711')
  expect(text).not.toContain('Anna')
  const without = text.slice(text.indexOf('\n\n')).split('\n').filter((line) => line && !line.startsWith('    at ') && !line.includes('HiggsFlow')).join('\n')
  expect(without).toBe([
    'First', '  NoAnswer', '  because of Error', '  because of Error, code ENOENT, in open',
    'Second', '  AggregateError', '  because of SyntaxError', '  because of Error, code 23505',
    'Third', '  Error, code ENOENT, in spawn',
    'Fourth', '  a string',
    'Fifth', '  an object',
    'Sixth', '  Error',
    'Seventh', '  DOMException AbortError, code 20, signal SIGTERM, status 503',
    'Eighth',
    'Ninth', '  Error',
  ].join('\n'))
  // A place in the app, without the folders of the user's Mac.
  expect(text).toMatch(/First\n {2}NoAnswer\n {4}at (\S+ )?test\/unit\/errorNotes\.test\.ts:\d+:\d+\n/)
  expect(text).not.toContain(process.cwd())
})

it('takes only text from the source of the app, which the compiler checks', async () => {
  const { read } = await newFile()
  const prompt: string = 'Anna misses the tram'
  const program = 'claude' as 'claude' | 'codex'
  const exit = 1 as number | null
  noteError('An Agent did not start', undefined, { program, exit, waited: 2.5, again: false, since: new Date(0), at: null })
  expect(await read()).toMatch(/An Agent did not start\n {2}program: claude, exit: 1, waited: 2.5, again: false, since: 1970-01-01T00:00:00.000Z\n$/)

  // `npm run typecheck` fails when one of these is allowed.
  const neverRun = () => {
    // @ts-expect-error: any text
    noteError(prompt)
    // @ts-expect-error: a part of it is any text
    noteError(`Not sent: ${prompt}`)
    // @ts-expect-error: it comes from outside
    noteError(JSON.parse(prompt))
    // @ts-expect-error: any text
    noteError('Not sent', null, { prompt })
    // @ts-expect-error: a part of it is any text
    noteError('Not sent', null, { program: `the ${prompt}` })
    // @ts-expect-error: it comes from outside
    noteError('Not sent', null, { said: JSON.parse(prompt) })
    // @ts-expect-error: the error belongs in its own place
    noteError('Not sent', null, { error: new Error(prompt) })
    // @ts-expect-error: a list can hold any text
    noteError('Not sent', null, { all: [prompt] })
    // @ts-expect-error: any text as a name
    noteError('Not sent', null, { [prompt]: 1 })
  }
  expect(neverRun).toBeTypeOf('function')

  // What the compiler was told can be wrong.
  noteError('Said by a program', null, { state: prompt as 'done', key: 'tok-1234567890-1234567890-abc' as 'done' })
  expect(await read()).not.toMatch(/Anna|tok-/)
  expect(await read()).toMatch(/Said by a program\n {2}state: \?, key: \?\n$/)
})

it('never fails itself', async () => {
  await newFile()
  const strange = Object.defineProperty(new Error(), 'code', { get() { throw new Error('No code') } })
  expect(() => noteError('First', strange)).not.toThrow()
  keepErrorNotes([], () => { throw new Error('The disk is full') })
  expect(() => noteError('Second')).not.toThrow()
})

it('keeps the file small by leaving out the oldest notes, and goes on after a restart', async () => {
  let time = 0
  const { folder, file, read } = await newFile(() => (time += 1000))
  const size = async () => (await stat(join(folder, 'errors.txt'))).size
  let largest = 0
  // As long as the notes of errors with several causes.
  const places = '\n    at somewhere src/main/index.ts:1:2'.repeat(50)
  for (let number = 0; number < 300; number++) {
    file.add(`A Result did not arrive\n  number: ${number}${places}` as ErrorNote)
    largest = Math.max(largest, await size())
  }
  expect(largest).toBeLessThanOrEqual(256 * 1024)
  expect(await size()).toBeGreaterThan(100 * 1024)
  const text = await read()
  // It still says what it is, and begins with a whole note.
  expect(text).toMatch(/^What went wrong in HiggsFlow, the newest last\. .+\n.+\n\n1970-\S+ · HiggsFlow 1\.2\.3, macOS 27\.0\nA Result did not arrive\n {2}number: \d+\n/)
  expect(text).toContain('number: 299\n')
  expect(text).not.toContain('number: 1\n')
  expect(await readdir(folder)).toEqual(['errors.txt'])

  const again = errorFile(join(folder, 'errors.txt'), 'HiggsFlow 1.2.4, macOS 27.0')
  keepErrorNotes([], again.add)
  noteError('After the restart')
  expect(await read()).toBe(`${text}${(await read()).slice(text.length)}`)
  expect(await read()).toMatch(/HiggsFlow 1\.2\.4, macOS 27\.0\nAfter the restart\n$/)
  // One note alone cannot fill it either.
  file.add('x'.repeat(1_000_000) as ErrorNote)
  expect(await size()).toBeLessThanOrEqual(256 * 1024)
  expect(await read()).toContain('After the restart')
})

it('notes what happens again and again once in ten minutes, and how often it did', async () => {
  let time = 0
  const { read } = await newFile(() => time)
  for (; time < 25 * 60_000; time += 1000) noteError('The end of a Run was not saved')
  noteError('Something else')
  const text = await read()
  expect(text.match(/The end of a Run was not saved/g)).toHaveLength(3)
  expect(text.match(/again 599 times/g)).toHaveLength(2)
  expect(text).toContain('Something else')
})

it('has something to show before anything went wrong', async () => {
  const { folder, file, read } = await newFile()
  expect(file.toShow()).toBe(join(folder, 'errors.txt'))
  expect(await read()).toContain('HiggsFlow sends this file to nobody.')
  // It leaves the notes there are as they are.
  noteError('First')
  file.toShow()
  expect(await read()).toContain('First')
  // Where it cannot be written, the folder is all there is to show.
  await writeFile(join(folder, 'no folder'), '')
  const nowhere = errorFile(join(folder, 'no folder', 'errors.txt'), '')
  expect(nowhere.toShow()).toBe(join(folder, 'no folder'))
  keepErrorNotes([], nowhere.add)
  expect(() => noteError('Second')).not.toThrow()
})
