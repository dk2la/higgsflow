import { expect, it } from 'vitest'
import { listActions } from '../../src/core'
import { newProject, testGenerator, USER } from '../core/helper'
import { enter, openTestServer, sharedCore, startIn } from './helper'

const fake = testGenerator()
const shared = sharedCore({ generator: fake.generator })

it('tells an Agent what is left of the Budget, and generates without asking as long as it fits', async () => {
  const { core, film, agent } = await startIn(shared(), 'Budget')
  const anna = await film.add('image', 'Anna', 'red coat')
  /** What each tool that tells of the Project says. */
  const told = async () => {
    const { projects } = await agent.read<{ projects: { id: string; budgetLeft?: number }[] }>('list_projects')
    const { project } = await agent.read<{ project: { budgetLeft?: number } }>('read_board')
    return [projects.find(({ id }) => id === film.id)!, project, await agent.read<{ budgetLeft?: number }>('read_price', { nodeId: anna })].map(({ budgetLeft }) => budgetLeft)
  }
  expect(await told()).toEqual([undefined, undefined, undefined])
  await film.act('set_budget', { id: film.id, credits: 3 })
  expect(await told()).toEqual([3, 3, 3])
  const { result, ...answer } = await agent.read<{ done: true; result: { id: string } }>('generate', { id: anna, credits: 2 })
  expect(answer).toEqual({ done: true, withinBudget: true, budgetLeft: 1 })
  expect((await core.snapshot()).rows.runs.map(({ id }) => id)).toContain(result.id)
  expect(await told()).toEqual([1, 1, 1])
  await fake.finish('Anna')
  await agent.read('wait_for_run', { id: result.id })
  expect(await agent.read('generate', { id: anna, credits: 2 })).toMatchObject({ done: false, approval: { credits: 2 } })
  expect(core.approvals()).toHaveLength(1)
})

it('says of a Run that nobody was asked about, and of an old question that this settled', async () => {
  const { core, film, agent } = await startIn(shared(), 'Settled')
  const [anna, max] = [await film.add('image', 'Anna', 'red coat'), await film.add('image', 'Max', 'beard')]
  const { approval } = await agent.read<{ approval: { id: string } }>('generate', { id: anna, credits: 2 })
  await film.act('set_budget', { id: film.id, credits: 9 })
  const together = await agent.read<{ results: unknown[] }>('do_together', { actions: [
    { action: 'rename_node', input: { id: max, name: 'Moritz' } }, { action: 'generate', input: { id: anna, credits: 2 } },
  ] })
  expect(together).toMatchObject({ done: true, step: { summary: 'rename Max and 1 more change' }, withinBudget: true, budgetLeft: 7 })
  expect(await agent.read('wait_for_approval', { id: approval.id })).toMatchObject({
    state: 'done', results: together.results, withinBudget: true,
    next: 'Nobody was asked any more, because you generated on the same Node within the Budget meanwhile. Only what the results name was done.',
  })
  // What takes nothing from the Budget says nothing about it, and neither does what the user approves.
  expect(await agent.read('rename_node', { id: max, name: 'Max' })).not.toHaveProperty('withinBudget')
  await film.act('set_budget', { id: film.id, credits: 1 })
  const { approval: next } = await agent.read<{ approval: { id: string } }>('generate', { id: max, credits: 2 })
  expect(await core.approve(USER, next.id)).toEqual({ ok: true })
  expect(await agent.read('wait_for_approval', { id: next.id })).not.toHaveProperty('withinBudget')
})

it('has no way for an Agent to change the Budget', async () => {
  const { film, agent } = await startIn(shared(), 'Only the user')
  expect(listActions().find(({ name }) => name === 'set_budget')).toMatchObject({ userOnly: true, undoable: false })
  const { tools } = await agent.client.listTools()
  expect(tools.map(({ name }) => name).filter((name) => name.includes('budget'))).toEqual([])
  expect(JSON.stringify(tools.map(({ inputSchema }) => inputSchema))).not.toContain('set_budget')
  expect(await agent.refused('do_together', { actions: [{ action: 'set_budget', input: { id: film.id, credits: 5 } }] }))
    .toBe('Only the user can do this. Ask them to do it in HiggsFlow.')
})

it('leaves the Budget as it is when the user stops the chat at the Board, and the next message goes on with it', async () => {
  const NAME = 'Claude Code (chat)'
  const core = shared()
  const film = await newProject(core, 'Stopped')
  const nodes = await Promise.all(['Anna', 'Max', 'Tram'].map((name) => film.add('image', name, `${name} at night`)))
  await film.act('set_budget', { id: film.id, credits: 7 })
  const server = await openTestServer(core)
  // The chat does this once the program is gone.
  const inChat = (message: string) => enter(server, server.letIn({ name: NAME, message: message }, () => core.stopAgent(NAME, message)).secret)
  const [first, second] = [await inChat('message-1'), await inChat('message-2')]
  const generate = { id: nodes[0], credits: 2 }
  expect(await first.read('generate', generate)).toMatchObject({ done: true, withinBudget: true, budgetLeft: 5 })

  const price = Promise.withResolvers<{ credits: number }>()
  fake.answers.price = () => price.promise
  const asked = fake.asked.length
  const stopped = [first.refused('generate', { id: nodes[1], credits: 2 }), second.refused('generate', { id: nodes[2], credits: 2 })]
  await expect.poll(() => fake.asked).toHaveLength(asked + 2)
  await server.stop(NAME)
  for (const reason of await Promise.all(stopped)) expect(reason).toContain('The user stopped you in HiggsFlow')
  price.resolve({ credits: 2 })
  const third = await inChat('message-3')
  expect(await third.read('read_price', { nodeId: nodes[1] })).toMatchObject({ credits: 2, budgetLeft: 5 })
  expect(await third.read('generate', { id: nodes[1], credits: 2 })).toMatchObject({ done: true, withinBudget: true, budgetLeft: 3 })
  expect(core.approvals().filter(({ project }) => project.id === film.id)).toEqual([])
})
