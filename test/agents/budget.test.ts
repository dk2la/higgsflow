import { expect, it } from 'vitest'
import { listActions } from '../../src/core'
import { testGenerator } from '../core/helper'
import { sharedCore, startIn } from './helper'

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
  const { result } = await agent.read<{ done: true; result: { id: string } }>('generate', { id: anna, credits: 2 })
  expect((await core.snapshot()).rows.runs.map(({ id }) => id)).toContain(result.id)
  expect(await told()).toEqual([1, 1, 1])
  await fake.finish('Anna')
  await agent.read('wait_for_run', { id: result.id })
  expect(await agent.read('generate', { id: anna, credits: 2 })).toMatchObject({ done: false, approval: { credits: 2 } })
  expect(core.approvals()).toHaveLength(1)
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
