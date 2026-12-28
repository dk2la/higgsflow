import { rename, rm } from 'node:fs/promises'
import { expect, it } from 'vitest'
import type { Core } from '../../src/core'
import type { AgentServer } from '../../src/agents'
import { emptyFolder, newProject, testGenerator, USER } from '../core/helper'
import { enter, FORMS, openTestServer, sharedCore, status } from './helper'

/** An Agent that the user stops hears it from whatever it uses or waits for, and the others notice nothing. */
const fake = testGenerator()
const shared = sharedCore({ generator: fake.generator, moveToTrash: (path) => rename(path, `${path} in the Trash`) })

const STOPPED = 'The user stopped you in HiggsFlow, so nothing you ask for is done. Do not try again or look for another way: tell them so, and wait until they say that you may go on.'

interface Asked { approval: { id: string } }

/** Two Agents, and a Project of their own to work in. */
async function twoAgents(core: Core, form?: keyof typeof FORMS) {
  const folder = await emptyFolder()
  const server = await openTestServer(core, { folder })
  const [claude, codex] = [await server.connect('Claude Code'), await server.connect('Codex')]
  return {
    folder, server, claude, codex, film: await newProject(core, 'Stopped'),
    working: await enter(server, claude.secret, form), other: await enter(server, codex.secret, form),
  }
}
const isStopped = (server: AgentServer) => Object.fromEntries(server.state().agents.map(({ name, stopped }) => [name, stopped]))

it('refuses a stopped Agent every tool there is, those that read included, until the user lets it continue', async () => {
  const core = shared()
  const { server, working, other, film } = await twoAgents(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const { tools } = await working.client.listTools()
  await server.stop('Claude Code')
  expect(isStopped(server)).toEqual({ 'Claude Code': true, Codex: false })

  // Also with a wrong input: nothing about the Board is said.
  for (const { name } of tools) expect(await working.refused(name), name).toBe(STOPPED)
  expect(await working.refused('rename_node', { id: anna, name: 'Hanna' })).toBe(STOPPED)
  expect((await working.client.listTools()).tools).toEqual(tools)
  await other.read('rename_node', { id: anna, name: 'Anne' })

  await server.letContinue('Claude Code')
  expect(isStopped(server)).toEqual({ 'Claude Code': false, Codex: false })
  await working.read('list_projects')
  await working.read('rename_node', { id: anna, name: 'Hanna' })
  expect((await film.node(anna)).name).toBe('Hanna')
})

it.each(Object.keys(FORMS) as (keyof typeof FORMS)[])('ends at once what a stopped Agent waits for, in form %s', async (form) => {
  const core = shared()
  const { server, working, other, film } = await twoAgents(core, form)
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'beard')]
  const { id: run } = await film.generate(anna)
  const mine = await working.read<Asked>('generate', { id: max, credits: 2 })
  const theirs = await other.read<Asked>('generate', { id: max, credits: 2 })
  const waiting = Promise.all([working.refused('wait_for_approval', { id: mine.approval.id }), working.refused('wait_for_run', { id: run })])
  const othersWait = other.read<{ state: string }>('wait_for_run', { id: run })

  await server.stop('Claude Code')
  expect(await waiting).toEqual([STOPPED, STOPPED])
  expect(core.approvals().map(({ id }) => id)).toEqual([theirs.approval.id])
  // The Run goes on, and who still waits for it hears of its end.
  await fake.finish('Anna')
  expect(await othersWait).toMatchObject({ state: 'done' })

  await server.letContinue('Claude Code')
  expect(await working.read('wait_for_approval', { id: mine.approval.id })).toMatchObject({
    state: 'declined', why: 'The user stopped you before it was done.',
  })
  core.decline(USER, theirs.approval.id, null)
})

it('holds after a restart, and so does letting the Agent continue', async () => {
  const core = shared()
  const { folder, server, claude, codex } = await twoAgents(core)
  await server.stop('Claude Code')
  await server.close()
  // What the core knows of it is gone with the app.
  core.letAgentContinue('Claude Code')

  const second = await openTestServer(core, { folder })
  expect(isStopped(second)).toEqual({ 'Claude Code': true, Codex: false })
  expect(await (await enter(second, claude.secret)).refused('list_projects')).toBe(STOPPED)
  await (await enter(second, codex.secret)).read('list_projects')
  await second.letContinue('Claude Code')
  await second.close()

  const third = await openTestServer(core, { folder })
  await (await enter(third, claude.secret)).read('list_projects')
})

it('declines what an Agent waits for when the user removes its access, and lets in a new one of the same name', async () => {
  const core = shared()
  const { server, claude, working, other, film } = await twoAgents(core)
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'beard')]
  const mine = await working.read<Asked>('generate', { id: anna, credits: 2 })
  const theirs = await other.read<Asked>('generate', { id: max, credits: 2 })
  const waiting = working.refused('wait_for_approval', { id: mine.approval.id })
  await server.remove(claude.agent.id)

  expect(await waiting).toBe(STOPPED)
  expect(await status(server.state().address, claude.secret)).toBe(401)
  expect(core.approvals().map(({ id }) => id)).toEqual([theirs.approval.id])
  expect(await core.approve(USER, mine.approval.id)).toMatchObject({ ok: false })
  const { agent, secret } = await server.connect('Claude Code')
  expect(agent).toMatchObject({ name: 'Claude Code', stopped: false })
  await (await enter(server, secret)).read('list_projects')
  core.decline(USER, theirs.approval.id, null)
})

it('stops an Agent also when that cannot be saved, and says so', async () => {
  const { folder, server, working } = await twoAgents(shared())
  await rm(folder, { recursive: true })
  await expect(server.stop('Claude Code')).rejects.toThrow('“Claude Code” is stopped, but this could not be saved')
  expect(isStopped(server)).toEqual({ 'Claude Code': true, Codex: false })
  expect(await working.refused('list_projects')).toBe(STOPPED)
  // What was not saved is not done.
  await expect(server.letContinue('Claude Code')).rejects.toThrow('This was not saved, so nothing was changed.')
  expect(await working.refused('list_projects')).toBe(STOPPED)
})
