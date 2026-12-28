import { expect, it } from 'vitest'
import { enter, openTestServer, sharedCore } from './helper'

const shared = sharedCore()

it('says that an Agent works when it uses a tool, reading included, and not when its program only connects', async () => {
  const asked: string[] = []
  const server = await openTestServer(shared(), { onWork: (agent) => asked.push(agent) })
  const claude = await enter(server, (await server.connect('Claude at home')).secret)
  await claude.client.listTools()
  expect(asked).toEqual([])
  // Once when it asks and once when it is answered, because an answer may take long.
  await claude.read('list_projects')
  expect(asked).toEqual(['Claude at home', 'Claude at home'])
  const codex = await enter(server, (await server.connect('Codex')).secret, '2025-06-18')
  await codex.refused('rename_node', { id: 'gone', name: 'x' })
  expect(asked.slice(2)).toEqual(['Codex', 'Codex'])
})
