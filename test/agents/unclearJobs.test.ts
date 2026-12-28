import { expect, it } from 'vitest'
import { testGenerator } from '../core/helper'
import { unclearNode } from '../core/unclearNode'
import { enter, openTestServer, sharedCore } from './helper'

const fake = testGenerator()
const shared = sharedCore({ generator: fake.generator })

/** An Agent, and a Node with Jobs of which nobody knows what became. */
async function start(variants: number) {
  const core = shared()
  const made = await unclearNode(core, fake, { variants })
  const server = await openTestServer(core)
  return { ...made, agent: await enter(server, (await server.connect('Codex')).secret) }
}
const ONLY_THE_USER = 'Only the user can settle this: HiggsFlow shows them what Higgsfield has, on the Node, in the large view of the Result it works on, or beside the Trash if these are gone. Its result may still come then, so do not generate the same again before they have.'

it('tells an Agent that a Run waits for the user, on the Node and when it waits for the Run', async () => {
  const { agent, anna, film, run, jobs, answer } = await start(2)
  const says = 'It is not known whether Higgsfield made 2 of 2 results: The connection was lost. HiggsFlow does not send it again, because it may have cost credits.'
  expect(await agent.read('read_node', { id: anna })).toMatchObject({ run, unclear: `${says} ${ONLY_THE_USER}` })
  expect(await agent.read('read_node', { id: anna })).not.toHaveProperty('lastRun')
  expect(await agent.read('read_board', { projectId: film.id })).toMatchObject({ nodes: [{ unclear: `${says} ${ONLY_THE_USER}` }] })
  expect(await agent.read('read_board', { projectId: film.id, form: 'short' })).toMatchObject({ nodes: [{ unclear: 2 }] })
  expect(await agent.read('wait_for_run', { id: run })).toMatchObject({
    state: 'failed', creditsUsed: 4, waitsForUser: ONLY_THE_USER, notArrived: [{ state: 'unclear', reason: 'The connection was lost.' }, { state: 'unclear' }],
  })

  await answer(null)
  await answer('theirs', jobs[1])
  const waiting = agent.read('wait_for_run', { id: run })
  await fake.finish('Anna')
  const over = await waiting
  expect(over).toMatchObject({ state: 'failed', creditsUsed: 4, results: [{ name: 'Anna' }], notArrived: [{ state: 'unrecognised', reason: 'Not recognised on Higgsfield.' }] })
  expect(over).not.toHaveProperty('waitsForUser')
  expect(await agent.read('read_node', { id: anna })).not.toHaveProperty('unclear')
})

it('names the Run that goes on, also when it is an earlier one', async () => {
  const { agent, anna, film, run, answer } = await start(1)
  await film.generate(anna)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toHaveLength(1)
  await answer('earlier')
  expect(await agent.read('read_node', { id: anna })).toMatchObject({ generating: 1, run })
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toHaveLength(2)
})

it('gives an Agent no way to settle it', async () => {
  const { agent, jobs: [id], states } = await start(1)
  const { tools } = await agent.client.listTools()
  expect(JSON.stringify(tools)).not.toContain('answer_unclear_job')
  for (const higgsfieldId of ['theirs', null]) {
    const input = { id, higgsfieldId }
    await expect(agent.client.callTool({ name: 'answer_unclear_job', arguments: input })
      .then(({ isError }) => { if (isError) throw new Error('refused') })).rejects.toThrow()
    expect(await agent.refused('do_together', { actions: [{ action: 'answer_unclear_job', input }] })).toMatch(/^Only the user can do this\./)
  }
  expect(await states()).toEqual(['failed', 'unclear'])
})
