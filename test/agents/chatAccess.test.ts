import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { emptyFolder, newProject, openTestCore, pictureFile, testGenerator } from '../core/helper'
import { enter, openTestServer, sharedCore, status } from './helper'

const shared = sharedCore()
const NAME = 'Claude Code (chat)'

it('lets the Agent of the chat in with a secret that is written nowhere and ends when the chat says so', async () => {
  const [core, folder] = [shared(), await emptyFolder()]
  const server = await openTestServer(core, { folder })
  const { address } = server.state()
  const terminal = await server.connect('Claude Code')
  const first = server.letIn(NAME, 'message-1')
  const second = server.letIn(NAME, 'message-2')
  expect(first.address).toBe(address)
  expect(new Set([first.secret, second.secret, terminal.secret]).size).toBe(3)
  // It is none of those the user connected.
  expect(server.state().agents.map(({ name }) => name)).toEqual(['Claude Code'])
  for (const { secret } of [first, second]) expect(await status(address, secret)).toBe(200)

  await first.end()
  await first.end()
  expect(await Promise.all([first, second, terminal].map(({ secret }) => status(address, secret)))).toEqual([401, 200, 200])
  await server.close()
  for (const file of await readdir(folder)) {
    const kept = await readFile(join(folder, file), 'utf8')
    for (const { secret } of [first, second]) expect(kept).not.toContain(secret)
  }
  await openTestServer(core, { folder })
  expect(await status(address, second.secret)).toBe(401)
})

it('tells the chat apart from the same program in a terminal, and links what it does to the message', async () => {
  const core = shared()
  const film = await newProject(core, 'Told apart')
  const server = await openTestServer(core)
  const anna = await film.add('image', 'Anna')
  const terminal = await enter(server, (await server.connect('Claude Code')).secret)
  const chat = await enter(server, server.letIn(NAME, 'message-1').secret)
  await terminal.read('rename_node', { id: anna, name: 'Max' })
  await chat.read('rename_node', { id: anna, name: 'Fox' })
  const later = await enter(server, server.letIn(NAME, 'message-2').secret)
  await later.read('rename_node', { id: anna, name: 'Red fox' })
  // Although these two came right after each other, each belongs to its message.
  expect((await core.activityOf(film.id, 3)).map(({ actor }) => actor)).toEqual([
    { kind: 'agent', name: NAME, message: 'message-2' }, { kind: 'agent', name: NAME, message: 'message-1' }, { kind: 'agent', name: 'Claude Code' },
  ])
  // To the Agent it is one conversation, whatever message it answers.
  const { changes } = await later.read<{ changes: { by: unknown }[] }>('read_activity', { projectId: film.id })
  expect(changes.slice(0, 4).map(({ by }) => by)).toEqual(['you', 'you', { agent: 'Claude Code' }, 'the user'])
  expect(JSON.stringify(changes)).not.toContain('message-')
  await expect(server.connect(' claude code (Chat) ')).rejects.toThrow('A name that ends with "(chat)" is for the Agent in the chat. Give it another one.')
})

it('gives the Agent of the chat no way to the files on this Mac', async () => {
  const core = shared()
  const film = await newProject(core, 'No files')
  const server = await openTestServer(core)
  const anna = await film.add('image', 'Anna')
  const terminal = await enter(server, (await server.connect('Claude Code')).secret)
  const chat = await enter(server, server.letIn(NAME, 'message-1').secret)
  const toolsOf = async ({ client }: typeof chat) => new Map((await client.listTools()).tools.map((tool) => [tool.name, tool]))
  const [all, inChat] = [await toolsOf(terminal), await toolsOf(chat)]
  const FILES = ['add_file', 'export_project', 'import_project']
  expect([...all.keys()].filter((name) => !inChat.has(name)).toSorted()).toEqual(FILES)
  for (const name of FILES) expect(JSON.stringify(inChat.get('do_together'))).not.toContain(name)

  // Nor when it asks all the same.
  const path = await pictureFile('private.png')
  const NO_FILES = 'The Agent in the chat cannot reach files on this Mac. Ask the user to do it in HiggsFlow. They can drop a file onto the Board.'
  const together = await chat.refused('do_together', { actions: [{ action: 'rename_node', input: { id: anna, name: 'Fox' } }, { action: 'add_file', input: { nodeId: anna, path } }] })
  expect(together).toBe(`${NO_FILES} That was Action 2 of 2, and none of them was done.`)
  expect(await chat.refused('add_file', { nodeId: anna, path })).toBe('There is no tool called "add_file".')
  expect(await film.results()).toEqual([])
  expect((await film.node(anna)).name).toBe('Anna')
  await terminal.read('add_file', { nodeId: anna, path })
})

it('says when nothing goes on any more that was asked for with a secret that has ended', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const server = await openTestServer(core)
  const access = server.letIn(NAME, 'message-1')
  const chat = await enter(server, access.secret)
  let answer!: (price: { credits: number }) => void
  fake.answers.price = () => new Promise((resolve) => { answer = resolve })
  void chat.textOf('generate', { id: anna, credits: 100 }).catch(() => {})
  await vi.waitFor(() => expect(answer).toBeDefined())
  let isOver = false
  const over = access.end().then(() => { isOver = true })
  expect(await status(server.state().address, access.secret)).toBe(401)
  expect([isOver, core.approvals()]).toEqual([false, []])
  answer({ credits: 2 })
  await over
  // The one who ended it can now decline this too.
  expect(core.approvals()).toMatchObject([{ agent: NAME, message: 'message-1', credits: 2 }])
})
