import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ask, askedAnew, filmWithAnna, runs, stands } from './asking'
import { AGENT, emptyFolder, newDataFolder, newProject, openTestCore, pictureFile, PNG, testGenerator, USER } from './helper'

it('keeps back everything that was sent together with Generate, and does all of it once the user approves', async () => {
  const { fake, core, film } = await filmWithAnna()
  const [style, max] = [crypto.randomUUID(), crypto.randomUUID()]
  const before = [await core.snapshot(), await core.activity()]
  const approval = await ask(core, [
    ['add_node', { id: style, projectId: film.id, kind: 'text', name: 'Style', x: 0, y: 0 }],
    ['write_text', { id: style, text: 'rain' }],
    ['add_node', { id: max, projectId: film.id, kind: 'image', name: 'Max', x: 300, y: 0 }],
    ['link', { from: style, to: max }],
    ['generate', { id: max, credits: 2 }],
  ])
  expect(approval).toMatchObject({ project: { name: 'Film' }, runs: [{ nodeId: max, name: 'Max', count: 1, credits: 2 }], others: 4 })
  expect([await core.snapshot(), await core.activity()]).toEqual(before)
  expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
  expect(await film.links()).toEqual(['Style > prompt of Max'])
  expect(await runs(core)).toMatchObject([{ nodeId: max, prompt: 'rain' }])
  expect((await core.activity(1))[0]).toMatchObject({ actor: AGENT, summary: 'add Style and 4 more changes' })
  await fake.finish('Max')
})

it('generates from a file that is added in the same go, and asks anew when there is another one in its place', async () => {
  const fake = testGenerator()
  const files = await emptyFolder()
  const core = await openTestCore(undefined, { generator: fake.generator, filesFolder: files })
  const film = await newProject(core)
  const scene = await film.add('image', 'Scene', 'at night')
  const path = await pictureFile('portrait.png')
  const asked: [string, unknown][] = [['add_file', { nodeId: scene, port: 'image_references', path }], ['generate', { id: scene, credits: 2 }]]
  const first = await ask(core, asked)
  expect(await ask(core, asked)).toEqual(first)
  // Nothing of it is in the folders of the user.
  expect((await readdir(files)).filter((name) => !name.startsWith('.'))).toEqual([])
  expect((await film.board()).results).toEqual([])

  await writeFile(path, Buffer.concat([PNG, Buffer.from('somebody else')]))
  const second = await askedAnew(core, first)
  expect(second.again).toBe('What would be generated has changed since you were asked.')
  expect(await core.approve(USER, second.id)).toEqual({ ok: true })
  const [added] = (await film.board()).results
  expect(added).toMatchObject({ name: 'portrait.png', status: 'kept', file: 'portrait.png' })
  // The Run is made from the Result that is there, and the Agent gets to know that one.
  expect(await runs(core)).toMatchObject([{ settings: { image_references: [added!.id] } }])
  expect(stands(core, first)).toMatchObject({ end: { state: 'done', results: [{ id: added!.id }, {}] } })
  expect(await readdir(join(files, 'Film'))).toEqual(['portrait.png'])
})

it('does the same with a 3D model of several files, whichever of them is another one', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const [chair, anna] = [await film.add('3d', 'Chair'), await film.add('image', 'Anna', 'red coat')]
  const folder = await emptyFolder()
  await writeFile(join(folder, 'chair.gltf'), JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'wood.png' }] }))
  await writeFile(join(folder, 'wood.png'), PNG)
  const asked: [string, unknown][] = [['add_file', { nodeId: chair, path: join(folder, 'chair.gltf') }], ['generate', { id: anna, credits: 2 }]]
  const first = await ask(core, asked)
  expect(await ask(core, asked)).toEqual(first)
  await writeFile(join(folder, 'wood.png'), Buffer.concat([PNG, Buffer.from('somebody else')]))
  const second = await askedAnew(core, first)
  expect(second.again).toBe('What would be generated has changed since you were asked.')
  expect(await core.approve(USER, second.id)).toEqual({ ok: true })
  expect((await film.board()).results).toMatchObject([{ file: 'Chair/chair.gltf', parts: ['Chair/wood.png'] }])
  expect(await runs(core)).toMatchObject([{ nodeId: anna }])
  await fake.finish('Anna')
})

it('keeps nothing of what waits when the app closes', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  const approval = await ask(core, [['generate', { id: anna, credits: 2 }]])
  const before = await core.snapshot()
  await core.close()
  expect(await core.approve(USER, approval.id)).toMatchObject({ ok: false })

  const again = await openTestCore(folder, { generator: fake.generator })
  expect(again.approvals()).toEqual([])
  expect(again.approval(AGENT, approval.id)).toBeNull()
  expect(await again.snapshot()).toEqual(before)
  expect(fake.sent).toEqual([])
})
