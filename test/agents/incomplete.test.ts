import { expect, it, vi } from 'vitest'
import { cubeGlb } from '../media/models3d'
import { openTestCore, testGenerator } from '../core/helper'
import { startIn } from './helper'

// The pauses between two tries grow up to minutes. Here none is longer than a moment.
vi.mock('node:timers/promises', async (original) => {
  const timers = await original<typeof import('node:timers/promises')>()
  return { ...timers, setTimeout: (ms: number, ...rest: []) => timers.setTimeout(Math.min(ms, 5), ...rest) }
})

it('says of a 3D model what Higgsfield did not hand out of it', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { generator, finish } = testGenerator()
  const fetch = async (address: string) => (address.endsWith('.glb') ? new Response(new Uint8Array(cubeGlb())) : new Response(null, { status: 404 }))
  const { film, agent } = await startIn(await openTestCore(undefined, { generator, fetch }), 'Robots')
  const robot = await film.add('3d', 'Robot', 'a robot', 'tripo_3d')
  await film.generate(robot)
  const names = ['robot.glb', ...['skin', 'wood', 'steel', 'glass', 'rust'].map((name) => `${name}.png`)]
  for (let tries = 0; tries < 10; tries++) await finish('Robot', names.map((name) => ({ name, src: `https://example.com/${name}` })))
  await expect.poll(() => film.results()).toEqual(['Robot: new'])
  const incomplete = 'Higgsfield did not hand out everything that belongs to it: "skin.png", "wood.png", "steel.png" and 2 others are missing.'
  expect(await agent.read('read_node', { id: robot })).toMatchObject({ results: [{ name: 'Robot', incomplete }] })
  expect(await agent.read('read_board')).toMatchObject({ nodes: [{ results: [{ name: 'Robot', incomplete }] }] })
})
