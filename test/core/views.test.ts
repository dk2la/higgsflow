import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Refusal, type Pictures } from '../../src/core'
import { FIRST_VIEW, type View3d } from '../../src/shared/view3d'
import { accepted, AGENT, DRAWN, emptyFolder, GLB, newDataFolder, newProject, openTestCore, pictureFile, refused, testGenerator, testPictures } from './helper'

/** A Project with a 3D model of the user's own. */
async function withModel(options: Parameters<typeof openTestCore>[1] = {}) {
  const [folder, filesFolder] = [await newDataFolder(), await emptyFolder()]
  const open = () => openTestCore(folder, { filesFolder, ...options })
  const core = await open()
  const film = await newProject(core)
  const model = await film.act('add_file', { nodeId: await film.add('3d', 'Dragon'), path: await pictureFile('dragon.glb', GLB) })
  return { open, core, film, model: model.id, inFolder: () => readdir(join(filesFolder, 'Film')) }
}

it('saves the view of a 3D model as a picture that remembers where it is from and can be used like any other', async () => {
  const { asked, pictures } = testPictures()
  const { open, core, film, model } = await withModel({ pictures })
  const view: View3d = { turn: 120, tilt: -10, zoom: 2.5, centre: [0.1, 0.4, 0], colours: false }
  const saved = await film.act('save_view', { resultId: model, view })
  expect(asked).toEqual([{ resultId: model, views: [view], size: { width: 1920, height: 1080 } }])

  await core.close()
  const again = await open()
  const { results } = await film.board(again)
  expect(results[1]).toMatchObject({
    id: saved.id, nodeId: '', kind: 'image', status: 'kept', origin: 'file', name: 'dragon view', file: 'dragon view.png', credits: 0,
    cameFrom: { resultId: model, view },
  })
  expect(await readFile((await again.fileOf(saved.id))!)).toEqual(DRAWN)
  const scene = await accepted<{ id: string }>(again, 'add_node', { projectId: film.id, kind: 'video', x: 0, y: 0 })
  await accepted(again, 'put_in_port', { nodeId: scene.id, resultId: saved.id, port: 'start_image' })
})

it('lets an Agent say only what differs from the first view', async () => {
  const { asked, pictures } = testPictures()
  const { core, model } = await withModel({ pictures })
  await accepted(core, 'save_view', { resultId: model }, AGENT)
  await accepted(core, 'save_view', { resultId: model, view: { turn: 180, colours: false } }, AGENT)
  expect(asked.map(({ views }) => views)).toEqual([[FIRST_VIEW], [{ ...FIRST_VIEW, turn: 180, colours: false }]])
  expect((await core.activity(1))[0]).toMatchObject({ summary: 'save a view of dragon.glb', actor: AGENT })
})

it('saves no view of what is no 3D model, is missing or cannot be drawn', async () => {
  const pictures: Pictures = { ...testPictures().pictures, of3d: () => Promise.reject(new Refusal('This app cannot show this 3D model.')) }
  const { core, film, model, inFolder } = await withModel({ pictures })
  const portrait = await film.picture(await film.add('image', 'Anna'), 'portrait.png')
  const before = await inFolder()
  expect(await refused(core, 'save_view', { resultId: model })).toBe('This app cannot show this 3D model.')
  expect(await refused(core, 'save_view', { resultId: portrait })).toBe('"portrait.png" is not a 3D model.')
  expect(await refused(core, 'save_view', { resultId: 'gone' })).toBe('This Result no longer exists.')
  expect(await refused(core, 'save_view', { resultId: model, view: { tilt: 91 } })).toMatch(/not allowed to have this value/)
  await rm((await core.fileOf(model))!)
  expect(await refused(core, 'save_view', { resultId: model })).toBe(
    'The file "Dragon.glb" is missing from the folder of this Project. Put it back and try again.',
  )
  expect(await film.results()).toEqual(['dragon.glb: kept', 'portrait.png: kept'])
  expect(await inFolder()).toEqual(before.filter((name) => name !== 'Dragon.glb'))
})

it('saves no view of what was generated for practice, and one of what was not', async () => {
  for (const practice of [true, undefined] as const) {
    const fake = testGenerator()
    const { asked, pictures } = testPictures()
    const { core, film } = await withModel({ pictures, generator: { ...fake.generator, practice } })
    const cube = await film.add('3d', 'Cube 1.5', 'a cube', 'tripo_3d')
    await film.act('generate', { id: cube, credits: 2 })
    await fake.finish('Cube 1.5', [{ name: 'cube.glb', src: `data:model/gltf-binary;base64,${GLB.toString('base64')}` }])
    await expect.poll(async () => (await film.board()).results).toHaveLength(2)
    const { id, name } = (await film.board()).results[1]!
    if (practice) expect(await refused(core, 'save_view', { resultId: id })).toBe(`"${name}" only stands for a 3D model. It was made for practice.`)
    else {
      await accepted(core, 'save_view', { resultId: id })
      expect((await film.board()).results.at(-1)).toMatchObject({ name: 'Cube 1.5 view', file: 'Cube 1.5 view.png' })
    }
    expect(asked).toHaveLength(practice ? 0 : 1)
  }
})
