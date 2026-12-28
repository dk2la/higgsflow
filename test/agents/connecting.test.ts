import { networkInterfaces } from 'node:os'
import { expect, it } from 'vitest'
import { newProject } from '../core/helper'
import { ask, enter, FORMS, openTestServer, sharedCore } from './helper'

const shared = sharedCore()

it.each(Object.keys(FORMS) as (keyof typeof FORMS)[])('lets an Agent with a secret read the Projects, in the form of %s', async (form) => {
  const core = shared()
  const film = await newProject(core, form)
  await core.useProject(film.id)
  const server = await openTestServer(core)
  const { secret } = await server.connect('Claude Code')

  const agent = await enter(server, secret, form)
  expect(agent.client.getNegotiatedProtocolVersion()).toBe(form)
  expect(agent.client.getInstructions()).toContain('list_projects')
  const { projects, open } = await agent.read<{ projects: unknown[]; open: unknown }>('list_projects')
  expect(open).toEqual({ id: film.id, name: form })
  expect(projects).toContainEqual({ id: 'example', name: 'Example: rainy city', nodes: 5 })
  expect(projects).toContainEqual({ id: film.id, name: form, nodes: 0 })
})

it('lets nobody in without a secret the user handed out, and no website at all', async () => {
  const server = await openTestServer(shared())
  const { secret } = await server.connect('Claude Code')
  const { address } = server.state()
  const { host } = new URL(address)

  const allowed = { host, authorization: `Bearer ${secret}` }
  expect(await ask(address, allowed)).toMatchObject({ status: 200 })
  expect(await ask(address, { ...allowed, host: host.replace('127.0.0.1', 'localhost') })).toMatchObject({ status: 200 })

  const NOT_KNOWN = 'HiggsFlow does not let this Agent in: its secret is missing or wrong, or the user removed it. Ask the user to choose "Connect an agent" in HiggsFlow and to paste what it shows.'
  for (const authorization of [undefined, '', 'Bearer', 'Bearer ', `Bearer ${secret.slice(1)}`, `Bearer ${secret}x`, `Basic ${secret}`, secret]) {
    expect(await ask(address, { host, authorization })).toEqual({ status: 401, reason: NOT_KNOWN })
  }

  // A page in a browser always sends its Origin. One that points its own name at this computer sends that name as Host.
  for (const origin of ['https://example.com', `http://${host}`, 'null']) {
    expect(await ask(address, { ...allowed, origin })).toEqual({ status: 403, reason: 'HiggsFlow answers no websites.' })
  }
  for (const foreign of ['example.com', `example.com:${new URL(address).port}`, '127.0.0.1', '127.0.0.1:1']) {
    expect(await ask(address, { ...allowed, host: foreign })).toEqual({ status: 403, reason: 'HiggsFlow answers only at its own address on this computer.' })
  }
  expect(await ask(address.replace('/mcp', '/other'), allowed)).toMatchObject({ status: 404 })
})

it('can be reached from this computer only', async () => {
  const server = await openTestServer(shared())
  const { port, hostname } = new URL(server.state().address)
  expect(hostname).toBe('127.0.0.1')
  const others = Object.values(networkInterfaces()).flat().flatMap((each) => (each && !each.internal && each.family === 'IPv4' ? each.address : []))
  for (const address of others) await expect(ask(`http://${address}:${port}/mcp`, {})).rejects.toThrow('ECONNREFUSED')
})
