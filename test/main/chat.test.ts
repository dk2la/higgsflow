import { realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { openChat, type ChatOptions } from '../../src/main/chat'
import type { Limits } from '../../src/main/chatRunner'
import { findPrograms, onlyIn } from '../../src/main/programs'
import type { ChatMessage } from '../../src/shared/chat'
import { keepErrorNotes } from '../../src/shared/errorNotes'
import { emptyFolder } from '../core/helper'
import { BEGINS, claudeStandIn, ENDS, recorded, writes, type Step } from '../standIn/claudeCode'

/** A chat on a stand-in for Claude Code. `last` is the newest message, as the user sees it. */
async function newChat(limits?: Limits, show?: ChatOptions['show']) {
  const root = await emptyFolder()
  const claude = await claudeStandIn(join(root, 'programs'))
  const chat = openChat({ programs: findPrograms(join(root, 'programs.json'), onlyIn(join(root, 'programs'))), folder: join(root, 'chat'), limits, show })
  onTestFinished(() => chat.close())
  const last = (projectId = 'film') => chat.messages(projectId).at(-1)
  const said = () => last()?.answer.map((part) => (part.kind === 'text' ? part.text : part.name))
  return { root, claude, chat, last, said }
}

it('shows an answer while it is written', async () => {
  const { claude, chat, last, said } = await newChat()
  await claude.plays(BEGINS, writes('A f'), { waitFor: 'more' }, writes('ox'), ENDS)
  expect(chat.send('film', 'What is red and lives in the woods?')).toBe(true)
  expect(last()).toMatchObject({ text: 'What is red and lives in the woods?', answer: [], state: 'working' })
  await expect.poll(said).toEqual(['A f'])
  expect(last()?.state).toBe('working')
  await claude.goOn('more')
  await expect.poll(() => last()?.state).toBe('done')
  expect(said()).toEqual(['A fox'])
})

it('starts the program in an empty folder, with none of its own tools, and without the message among the arguments', async () => {
  const { root, claude, chat, last } = await newChat()
  // As in a terminal in which Claude Code itself runs. The program would take itself for a part of that session.
  vi.stubEnv('CLAUDECODE', '1')
  vi.stubEnv('CLAUDE_CODE_SESSION_ID', 'another')
  vi.stubEnv('CLAUDE_CODE_MESSAGING_SOCKET', '/tmp/another')
  // A way to sign in is left alone.
  vi.stubEnv('CLAUDE_CODE_USE_BEDROCK', '0')
  onTestFinished(() => { vi.unstubAllEnvs() })
  chat.send('film', 'A secret about @/etc/hosts')
  await expect.poll(() => last()?.state).toBe('done')

  const [start, ...others] = await claude.starts()
  expect(others).toEqual([])
  expect(start).toMatchObject({ message: 'A secret about @/etc/hosts', folder: await realpath(join(root, 'chat')), files: [] })
  // Exactly those that were tried with the real one.
  const prompt = start!.args.indexOf('--system-prompt') + 1
  expect(start!.args.toSpliced(prompt, 1, '…')).toEqual([
    '--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--tools', '', '--restricted', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--disable-slash-commands', '--permission-mode', 'dontAsk', '--no-chrome', '--system-prompt', '…',
  ])
  expect(start!.args[prompt]).toContain('HiggsFlow')
  expect(start!.variables).toEqual(expect.arrayContaining(['HOME', 'PATH', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS']))
  expect(start!.variables.filter((name) => /^CLAUDECODE$|^CLAUDE_CODE_(SESSION|MESSAGING)/.test(name))).toEqual([])
})

it('hands on a message that begins with a slash as a message, not as a command of the program', async () => {
  const { claude, chat, last, said } = await newChat()
  chat.send('film', '/clear is a word I like')
  await expect.poll(() => last()?.state).toBe('done')
  expect(said()).toEqual(['A fox\n\nin the **snow**.'])
  expect((await claude.starts())[0]!.message).toMatch(/^\S\/clear is a word I like$/)
  expect(last()?.text).toBe('/clear is a word I like')
})

it('tells what the Agent did between its texts, by the names of our own Actions', async () => {
  const { claude, chat, last } = await newChat()
  const steps = recorded('action')
  const answered = steps.findIndex((line) => line.type === 'user')
  await claude.plays(...steps.slice(0, answered), { waitFor: 'action' }, ...steps.slice(answered))
  chat.send('film', 'Call it Fox')
  const action = { kind: 'action', id: 'toolu_1', name: 'rename_node', input: { id: 'n1', name: 'Fox' } }
  await expect.poll(() => last()?.answer).toEqual([{ kind: 'text', text: 'I will rename it.' }, { ...action, state: 'running' }])
  await claude.goOn('action')
  await expect.poll(() => last()?.state).toBe('done')
  expect(last()?.answer).toEqual([
    { kind: 'text', text: 'I will rename it.' }, { ...action, state: 'done' }, { kind: 'text', text: '1\n2\n3\n4\n5\n6\n7\n8' },
  ])

  // An Action that failed, one that was not over, and two texts with nothing between them.
  const failing = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true, content: 'No such Node' }] } }
  const newText = { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } }
  const begun = steps.find((line) => line.type === 'assistant' && JSON.stringify(line).includes('"type":"tool_use"'))!
  const second = JSON.parse(JSON.stringify(begun).replaceAll('toolu_1', 'toolu_2')) as Step
  await claude.plays(...steps.slice(0, answered), second, failing, newText, writes('It is gone.'), newText, writes('Sorry.'), ENDS)
  chat.send('film', 'Again')
  await expect.poll(() => last()?.state).toBe('done')
  expect(last()?.answer.slice(1)).toEqual([
    { ...action, state: 'failed' }, { ...action, id: 'toolu_2', state: 'failed' }, { kind: 'text', text: 'It is gone.\n\nSorry.' },
  ])
})

it('passes over lines it does not know, and shows an answer that was not sent in pieces', async () => {
  const { claude, chat, last, said } = await newChat()
  await claude.plays(
    BEGINS, { print: 'Update available!\n\n[1, 2]\nnull\n"text"\n{"type":\n' }, { type: 'from_the_future', text: 'x' }, { type: 'assistant' },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'future_delta', text: 7 } } }, { type: 'user', message: { content: 'x' } },
    writes('Лиса 🦊'), ENDS, writes('too late'),
  )
  chat.send('film', 'A fox')
  await expect.poll(() => last()?.state).toBe('done')
  expect(said()).toEqual(['Лиса 🦊'])
  await claude.plays(BEGINS, ENDS)
  chat.send('film', 'Again')
  await expect.poll(() => last()?.state).toBe('done')
  expect(said()).toEqual(['A fox\n\nin the **snow**.'])
})

it('keeps what was said when the program stops in the middle, and says that it did', async () => {
  const { claude, chat, last, said } = await newChat()
  const stopsWith = async (...steps: Step[]) => {
    await claude.plays(...steps)
    expect(chat.send('film', 'A fox')).toBe(true)
    await expect.poll(() => last()?.state).toBe('failed')
    return last()?.problem
  }
  const advice = 'Send your message again. If that does not help, update Claude Code.'
  expect(await stopsWith(BEGINS, writes('A f'), { print: '{"type":"stream_event","event":{"type":"content_blo' }, { exit: 1 }))
    .toBe(`Claude Code stopped before it had answered. ${advice}`)
  expect(said()).toEqual(['A f'])
  // Whole, but without the end of the line.
  expect(await stopsWith(BEGINS, { print: JSON.stringify(writes('A fox')) }, { exit: 0 })).toContain('stopped before it had answered')
  expect(said()).toEqual(['A fox'])
  expect(await stopsWith({ error: "error: unknown option '--restricted'\n(Did you mean something else?)\n" }, { exit: 1 }))
    .toBe(`Claude Code stopped before it had answered. It said: “error: unknown option '--restricted'”. ${advice}`)
})

/** How Claude Code fails: a line with the reason, and an ending that says "success" all the same. */
const failsWith = (error: string, words: string): Step[] => [
  { type: 'assistant', error, message: { content: [{ type: 'text', text: words }] } },
  { ...ENDS, is_error: true, result: words },
  { exit: 1 },
]

it('says what to do when Claude Code is not there or not signed in, and sends the message again', async () => {
  const { claude, chat, last, said } = await newChat()
  await rename(claude.file, `${claude.file} moved`)
  chat.send('film', 'A fox')
  await expect.poll(() => last()?.state).toBe('failed')
  expect(last()?.problem).toBe('Claude Code was not found on this Mac.')

  await rename(`${claude.file} moved`, claude.file)
  await claude.plays(...recorded('signed-out'), { exit: 1 })
  const { id } = last()!
  expect(chat.again('film')).toBe(true)
  expect(last()).toMatchObject({ id, text: 'A fox', state: 'working', problem: null })
  await expect.poll(() => last()?.state).toBe('failed')
  expect(last()).toMatchObject({
    answer: [], problem: 'Claude Code is not signed in. Open Terminal, enter “claude auth login” and sign in there. Then send your message again.',
  })

  await claude.plays(...recorded('answer'))
  chat.again('film')
  await expect.poll(() => last()?.state).toBe('done')
  expect(said()).toEqual(['A fox\n\nin the **snow**.'])
  expect(last()).toMatchObject({ id, problem: null })
  expect(chat.messages('film')).toHaveLength(1)
  // It was answered, so there is nothing to send again.
  expect(chat.again('film')).toBe(false)
  expect(chat.again('another')).toBe(false)
})

it('says in plain words that the plan is at its limit, and when that ends', async () => {
  const { claude, chat, last } = await newChat()
  const fails = async (...steps: Step[]) => {
    await claude.plays(BEGINS, ...steps)
    chat.send('film', 'A fox')
    await expect.poll(() => last()?.state).toBe('failed')
    return { problem: last()?.problem, until: last()?.until }
  }
  const LIMIT = 'Your Claude plan has reached its limit. You can send your message again when it ends.'
  const reached = failsWith('rate_limit', "You've hit your session limit · resets 3pm (Europe/Berlin)")
  const ends = Math.floor(Date.now() / 1000) + 3600
  const limits = (status: string, resetsAt?: number) => ({ type: 'rate_limit_event', rate_limit_info: { status, resetsAt, rateLimitType: 'five_hour' } })
  expect(await fails(limits('rejected', ends), ...reached)).toEqual({ problem: LIMIT, until: ends * 1000 })
  // The time of a limit that was not reached is not the one that counts.
  expect(await fails(limits('allowed', ends), ...reached)).toEqual({ problem: LIMIT, until: null })
  expect(await fails(limits('rejected'), ...reached)).toEqual({ problem: LIMIT, until: null })
  // Told to slow down, which has nothing to do with the plan.
  expect(await fails(limits('allowed', ends), ...failsWith('rate_limit', 'Server is temporarily limiting requests'))).toEqual({
    problem: 'Claude Code could not answer. It said: “Server is temporarily limiting requests”. Send your message again.', until: null,
  })
  expect(await fails(...failsWith('server_error', 'API Error: 500 Internal server error'))).toMatchObject({
    problem: 'Claude Code could not answer. It said: “API Error: 500 Internal server error”. Send your message again.',
  })
  // The key is wrong. Signing in would not help.
  expect(await fails(...failsWith('authentication_failed', 'Invalid API key · Fix external API key'))).toMatchObject({
    problem: 'Claude Code could not answer. It said: “Invalid API key · Fix external API key”. Send your message again.',
  })
})

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
const SESSION = String(BEGINS.session_id)
const resumed = (args: string[]) => (args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null)

it('goes on in the conversation of a Project, one message at a time', async () => {
  const { claude, chat, last } = await newChat()
  await claude.plays(BEGINS, writes('A fox'), { waitFor: 'end' }, ENDS)
  expect(chat.send('film', 'An animal')).toBe(true)
  expect([chat.send('film', 'Another'), chat.again('film')]).toEqual([false, false])
  // Another Project has a conversation of its own.
  expect(chat.send('song', 'A melody')).toBe(true)
  await claude.goOn('end')
  await expect.poll(() => [last('film')?.state, last('song')?.state]).toEqual(['done', 'done'])
  chat.send('film', 'A bit more')
  await expect.poll(() => last()?.state).toBe('done')
  expect(chat.messages('film').map((message) => message.text)).toEqual(['An animal', 'A bit more'])
  const starts = await claude.starts()
  expect(starts.map(({ message }) => message).toSorted()).toEqual(['A bit more', 'A melody', 'An animal'])
  expect(starts.map(({ args }) => resumed(args))).toEqual([null, null, SESSION])
})

it('stops the Agent, keeps what it said, and goes on from there', async () => {
  const { claude, chat, last, said } = await newChat()
  await claude.plays(BEGINS, writes('Once upon'), { waitFor: 'never' })
  chat.send('film', 'A long story')
  await expect.poll(said).toEqual(['Once upon'])
  const { pid } = (await claude.starts())[0]!
  await chat.stop('film')
  expect(isRunning(pid)).toBe(false)
  expect(last()).toMatchObject({ state: 'stopped', problem: null, answer: [{ kind: 'text', text: 'Once upon' }] })
  await chat.stop('film')

  await claude.plays(...recorded('answer'))
  expect(chat.send('film', 'Something else')).toBe(true)
  await expect.poll(() => last()?.state).toBe('done')
  expect(resumed((await claude.starts())[1]!.args)).toBe(SESSION)

  // Before the program was even found.
  chat.send('song', 'A melody')
  await chat.stop('song')
  expect(last('song')?.state).toBe('stopped')
  expect(await claude.starts()).toHaveLength(2)
})

it('ends a program that hangs: when the user stops it, when it never begins, and when it stays after its answer', async () => {
  const { claude, chat, last, said } = await newChat({ begin: 60_000, end: 100, stop: 100 })
  const state = () => last()?.state
  await claude.plays(BEGINS, writes('Hm'), { hangs: true })
  chat.send('film', 'A fox')
  await expect.poll(said).toEqual(['Hm'])
  await chat.stop('film')
  expect(state()).toBe('stopped')

  await claude.plays(BEGINS, writes('A fox'), ENDS, { hangs: true })
  chat.send('film', 'A fox')
  await expect.poll(state).toBe('done')
  expect((await claude.starts()).map(({ pid }) => isRunning(pid))).toEqual([false, false])

  const { claude: silent, chat: another, last: lastThere } = await newChat({ begin: 1000, end: 100, stop: 100 })
  await silent.plays({ hangs: true })
  another.send('film', 'A fox')
  await expect.poll(() => lastThere()?.state).toBe('failed')
  expect(lastThere()?.problem).toBe('Claude Code did not answer. Send your message again.')
  expect((await silent.starts()).filter(({ pid }) => isRunning(pid))).toEqual([])
})

it('ends everything when the app quits', async () => {
  const { claude, chat, last } = await newChat({ begin: 60_000, end: 100, stop: 100 })
  await claude.plays(BEGINS, { hangs: true })
  chat.send('film', 'A fox')
  chat.send('song', 'A melody')
  await expect.poll(async () => (await claude.starts()).length).toBe(2)
  await chat.close()
  expect((await claude.starts()).map(({ pid }) => isRunning(pid))).toEqual([false, false])
  expect([last('film')?.state, last('song')?.state]).toEqual(['stopped', 'stopped'])
  expect(chat.send('film', 'More')).toBe(false)
})

it('ends a version that has tools nobody allowed, and tells what else differs from what the panel says', async () => {
  const { claude, chat, last } = await newChat()
  await claude.plays({ ...BEGINS, tools: ['mcp__higgsflow__rename_node', 'Bash'] }, { waitFor: 'never' })
  chat.send('film', 'A fox')
  await expect.poll(() => last()?.state).toBe('failed')
  expect(last()?.problem).toBe('This version of Claude Code (2.1.358) can do more on your Mac than HiggsFlow allows, so it was stopped. Look for a new version of HiggsFlow.')
  expect(isRunning((await claude.starts())[0]!.pid)).toBe(false)

  await claude.plays({ ...BEGINS, claude_code_version: '3.0.0', apiKeySource: 'ANTHROPIC_API_KEY' }, ENDS)
  chat.send('film', 'A fox')
  await expect.poll(() => last()?.state).toBe('done')
  expect(last()?.notes).toEqual([
    'It uses the API key that is set on this Mac, not your plan. Anthropic charges for that.',
    'HiggsFlow was tried with Claude Code 2.1.358, and this is 3.0.0.',
  ])
  await claude.plays(...recorded('answer'))
  chat.send('film', 'A fox')
  await expect.poll(() => last()?.state).toBe('done')
  expect(last()?.notes).toEqual([])
})

it('does not make the user wait for a program that is still looked for', async () => {
  const chat = openChat({ programs: { toStart: () => new Promise(() => {}) }, folder: join(await emptyFolder(), 'chat') })
  chat.send('film', 'A fox')
  await chat.stop('film')
  expect(chat.messages('film')[0]!.state).toBe('stopped')
  chat.send('film', 'A fox')
  await chat.close()
})

it('shows every change, but not one by one when they come fast', async () => {
  const shown: { at: number; projectId: string; message: ChatMessage }[] = []
  const { claude, chat } = await newChat(undefined, (projectId, message) => shown.push({ at: performance.now(), projectId, message: structuredClone(message) }))
  const pieces = Array.from({ length: 300 }, (_, index) => `${index} `)
  const [first, rest] = [pieces.slice(0, 150), pieces.slice(150)]
  await claude.plays(BEGINS, { waitFor: 'first' }, ...first.map(writes), { waitFor: 'rest' }, ...rest.map(writes), ENDS)
  chat.send('film', 'Count')
  await expect.poll(() => shown[0]).toMatchObject({ projectId: 'film', message: { text: 'Count', answer: [], state: 'working' } })
  const answer = () => shown.at(-1)!.message.answer
  await claude.goOn('first')
  await expect.poll(answer).toEqual([{ kind: 'text', text: first.join('') }])
  await claude.goOn('rest')
  await expect.poll(() => shown.at(-1)!.message.state).toBe('done')
  expect(answer()).toEqual([{ kind: 'text', text: pieces.join('') }])
  // However fast or slow this computer is.
  expect(Math.min(...shown.slice(1).map(({ at }, index) => at - shown[index]!.at))).toBeGreaterThan(30)
})

it('says so when what is there cannot be started', async () => {
  const { claude, chat, last } = await newChat()
  const hidden = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => hidden.mockRestore())
  await rm(claude.file)
  // Scripts for a program that is not there and for one that cannot be there. Node tells of the second in another way.
  for (const program of ['/nowhere/node', '/dev/null/node']) {
    await writeFile(claude.file, `#!${program}\n`, { mode: 0o755 })
    chat.send('film', 'A fox')
    await expect.poll(() => last()?.state).toBe('failed')
    expect(last()?.problem).toBe('Claude Code could not be started. Install it again, or choose another one under "Installed programs" in the command menu (⌘K).')
  }
})

it('notes what went wrong with the program, but nothing that was said to it or by it', async () => {
  const hidden = vi.spyOn(console, 'error').mockImplementation(() => {})
  const notes: string[] = []
  keepErrorNotes([], (note) => { notes.push(note) })
  onTestFinished(() => { keepErrorNotes([], () => {}); hidden.mockRestore() })
  const { root, claude, chat, last } = await newChat()
  const noted = async (...steps: Step[]) => {
    await claude.plays(...steps)
    const before = notes.length
    chat.send('film', 'Anna misses the tram')
    await expect.poll(() => last()?.state).not.toBe('working')
    return notes.slice(before).map((note) => note.split('\n').slice(0, 2).join('\n'))
  }
  const ended = "An Agent's program ended without an answer\n  program: claude"
  const repeats = { error: 'Error: cannot answer "Anna misses the tram" with token tok-123\n' }
  expect(await noted(BEGINS, writes('Anna is late'), repeats, { exit: 3 })).toEqual([`${ended}, silent: false, exit: 3`])
  expect(await noted(repeats, { exit: 1 })).toEqual([`${ended}, silent: true, exit: 1`])
  expect(await noted(BEGINS, ...failsWith('server_error: Anna', 'API Error: 500 for "Anna misses the tram"'))).toEqual(['Claude Code could not answer'])

  // Up to the user, so nothing went wrong.
  expect(await noted(...recorded('signed-out'), { exit: 1 })).toEqual([])
  expect(await noted(...recorded('answer'))).toEqual([])
  await claude.plays(BEGINS, { waitFor: 'nothing' })
  chat.send('film', 'Anna misses the tram')
  await expect.poll(async () => (await claude.starts()).length).toBe(6)
  await chat.stop('film')
  expect(notes).toHaveLength(3)
  await rm(claude.file)
  expect(await noted()).toEqual([])

  await writeFile(claude.file, '#!/nowhere/node\n', { mode: 0o755 })
  expect(await noted()).toEqual(["An Agent's program could not be started\n  program: claude"])
  expect(notes.at(-1)).toContain('code ENOENT')
  // The folder it works in cannot be made.
  await rm(join(root, 'chat'), { recursive: true })
  await writeFile(join(root, 'chat'), '')
  expect(await noted()).toEqual(['An Agent could not be asked\n  program: claude'])
  for (const text of ['Anna', 'tram', 'tok-123', 'API Error', root, '--print']) expect(notes.join('\n')).not.toContain(text)
})

it('repeats only a short line of what the program says, without anything that is not for reading', async () => {
  const { claude, chat, last } = await newChat()
  const repeats = async (...steps: Step[]) => {
    await claude.plays(...steps, { exit: 1 })
    chat.send('film', 'A fox')
    await expect.poll(() => last()?.state).toBe('failed')
    return /It said: “(.*)”\./s.exec(last()!.problem!)?.[1]
  }
  // Colours, a bell, a sign that turns the direction of reading, and more lines.
  expect(await repeats({ error: '\n\u001b[31mError:\u001b[0m\u0007 no\troom \u202eon the disk\r\n    at main (cli.js:1:1)\n' })).toBe('Error: no room on the disk')
  expect(await repeats({ error: `No ${'fox '.repeat(200)}\n` })).toMatch(/^No fox [fox ]{100,200}…$/)
  // People show others what is on their screen.
  expect(await repeats(BEGINS, ...failsWith('authentication_failed', `Invalid API key sk-ant-api03-${'aB3_-'.repeat(18)}`))).toBe('Invalid API key …')
  expect(await repeats({ error: '\u001b[2K\u0000\n' })).toBeUndefined()
})
