import { execFile } from 'node:child_process'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { HOUR } from '../core/backupHelper'
import { emptyFolder, NOON } from '../core/helper'
import { enter, openTestServer, sharedCore, status } from './helper'

const shared = sharedCore()

it('knows its Agents at the same address after a restart, and keeps no secret', async () => {
  const [core, folder] = [shared(), await emptyFolder()]
  const first = await openTestServer(core, { folder, now: () => NOON })
  const claude = await first.connect('Claude Code')
  const codex = await first.connect('Codex')
  await enter(first, codex.secret)
  const before = first.state()
  await first.close()

  for (const file of await readdir(folder)) {
    const kept = await readFile(join(folder, file), 'utf8')
    for (const { secret } of [claude, codex]) expect(kept).not.toContain(secret)
  }
  const second = await openTestServer(core, { folder })
  expect(second.state()).toEqual(before)
  expect(second.state().agents).toEqual([
    { id: claude.agent.id, name: 'Claude Code', connectedAt: NOON, lastActive: null, stopped: false },
    { id: codex.agent.id, name: 'Codex', connectedAt: NOON, lastActive: NOON, stopped: false },
  ])
  await enter(second, claude.secret)
})

it('removes one Agent at once without disturbing the others', async () => {
  const [core, folder] = [shared(), await emptyFolder()]
  const server = await openTestServer(core, { folder })
  const { address } = server.state()
  const [claude, codex] = [await server.connect('Claude Code'), await server.connect('Codex')]
  const working = await enter(server, codex.secret)

  await server.remove(claude.agent.id)
  await server.remove(claude.agent.id) // pressed twice
  expect(server.state().agents.map(({ name }) => name)).toEqual(['Codex'])
  expect(await status(address, claude.secret)).toBe(401)
  await working.read('list_projects')

  await server.close()
  await openTestServer(core, { folder })
  expect(await status(address, claude.secret)).toBe(401)
  expect(await status(address, codex.secret)).toBe(200)
})

it('tells its Agents apart by name, and says when each was last active', async () => {
  let now = NOON
  const server = await openTestServer(shared(), { now: () => now })
  const first = await server.connect('  Claude Code ')
  // The user lost the text to paste, and made a new one.
  const second = await server.connect('Claude Code')
  const third = await server.connect('claude code')
  expect([first, second, third].map(({ agent }) => agent.name)).toEqual(['Claude Code', 'Claude Code 2', 'claude code 3'])
  await expect(server.connect('  ')).rejects.toThrow('Give the Agent a name.')

  now += HOUR
  await enter(server, second.secret)
  expect(server.state().agents.map(({ lastActive }) => lastActive)).toEqual([null, NOON + HOUR, null])
})

it('closes only after it has saved when an Agent was active', async () => {
  let now = NOON
  const folder = await emptyFolder()
  const server = await openTestServer(shared(), { folder, now: () => now })
  const { secret } = await server.connect('Codex')
  const { address } = server.state()
  // Whoever writes into such a file waits until somebody reads it.
  const file = join(folder, 'agents.json.new')
  await promisify(execFile)('mkfifo', [file])
  now += HOUR
  expect(await status(address, secret)).toBe(200)
  let isRead = false
  const closing = server.close().then(() => isRead)
  await expect.poll(() => status(address, secret).catch(() => 'closed')).toBe('closed')
  isRead = true
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ agents: [{ name: 'Codex', lastActive: NOON + HOUR }] })
  expect(await closing).toBe(true)
})

it('lets nobody in when the file of the Agents is damaged, and works on', async () => {
  const [core, folder] = [shared(), await emptyFolder()]
  const server = await openTestServer(core, { folder })
  const { secret } = await server.connect('Codex')
  await server.close()
  const [file] = await readdir(folder)
  await writeFile(join(folder, file!), '{"agents": [{"name":')

  const again = await openTestServer(core, { folder })
  expect(again.state().agents).toEqual([])
  expect(await status(again.state().address, secret)).toBe(401)
  await enter(again, (await again.connect('Codex')).secret)
})
