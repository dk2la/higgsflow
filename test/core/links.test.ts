import { expect, it } from 'vitest'
import { fullText } from '../../src/shared/board'
import { newProject, openTestCore, refused } from './helper'

it('uses references before frames, unless a Port is given', async () => {
  const film = await newProject(await openTestCore())
  const [anna, max] = [await film.add('image', 'Anna'), await film.add('image', 'Max')]
  const scene = await film.add('video', 'Scene')
  const first = await film.act('link', { from: anna, to: scene })
  await film.act('link', { from: max, to: scene, port: 'end_image' })
  expect(await film.links()).toEqual(['Anna > image_references of Scene', 'Max > end_image of Scene'])
  await film.act('unlink', { ids: [first.id] })
  expect(await film.links()).toEqual(['Max > end_image of Scene'])
})

it('passes texts down in the order they were linked', async () => {
  const film = await newProject(await openTestCore())
  const [one, two] = [await film.add('text', 'One', 'one'), await film.add('text', 'Two', 'two')]
  const anna = await film.add('image', 'Anna', 'own')
  const first = await film.act('link', { from: one, to: anna })
  await film.act('link', { from: two, to: anna })
  const text = async () => fullText(await film.board(), await film.node(anna))
  expect(await text()).toBe('one\n\ntwo\n\nown')
  await film.act('unlink', { ids: [first.id] })
  await film.act('link', { from: one, to: anna })
  expect(await text()).toBe('two\n\none\n\nown')
})

it('holds either a Link or an Asset in a Port for one file, whichever came last', async () => {
  const film = await newProject(await openTestCore())
  const [anna, max] = [await film.add('image', 'Anna'), await film.add('image', 'Max')]
  const scene = await film.add('video', 'Scene')
  const [portrait, pose] = [await film.picture(anna, 'portrait.png'), await film.picture(anna, 'pose.png')]
  const port = 'start_image'
  const inside = async () => [await film.links(), (await film.node(scene)).attached?.[port] ?? []]

  await film.act('link', { from: anna, to: scene, port })
  await film.act('link', { from: max, to: scene, port })
  expect(await inside()).toEqual([['Max > start_image of Scene'], []])
  await film.act('put_in_port', { nodeId: scene, resultId: portrait, port })
  expect(await inside()).toEqual([[], [portrait]])
  await film.act('put_in_port', { nodeId: scene, resultId: pose, port })
  expect(await inside()).toEqual([[], [pose]])
  await film.act('link', { from: anna, to: scene, port })
  expect(await inside()).toEqual([['Anna > start_image of Scene'], []])
})

it('holds Links and Assets together in a Port for several files, the newest last', async () => {
  const film = await newProject(await openTestCore())
  const anna = await film.add('image', 'Anna')
  const scene = await film.add('video', 'Scene')
  const [one, two] = [await film.picture(anna, 'one.png'), await film.picture(anna, 'two.png')]
  await film.act('restore_result', { id: one })
  await film.act('link', { from: anna, to: scene })
  for (const resultId of [one, two, one]) await film.act('put_in_port', { nodeId: scene, resultId })
  expect(await film.links()).toEqual(['Anna > image_references of Scene'])
  expect((await film.node(scene)).attached).toEqual({ image_references: [two, one] })
  expect(await film.results()).toEqual(['one.png: kept', 'two.png: kept']) // using it keeps it
  await film.act('take_out_of_port', { nodeId: scene, resultId: two, port: 'image_references' })
  expect((await film.node(scene)).attached).toEqual({ image_references: [one] })
  expect(await film.results()).toHaveLength(2)
})

it('keeps what a new Model cannot use, and adds nothing there', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const scene = await film.add('video', 'Scene')
  const picture = await film.picture(scene, 'pose.png', 'image_references')
  await film.act('link', { from: anna, to: scene })
  await film.act('choose_model', { id: scene, modelId: 'kling3_0' })
  expect(await film.links()).toEqual(['Anna > image_references of Scene'])
  expect((await film.node(scene)).attached).toEqual({ image_references: [picture] })
  const max = await film.add('image', 'Max')
  expect(await refused(core, 'link', { from: max, to: scene, port: 'image_references' })).toBe('Kling v3.0 has no "image references" input.')
})

it('refuses what does not fit, with a sentence, and changes nothing', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const elsewhere = await (await newProject(core, 'Other')).add('text', 'Far')
  const [a, b, c] = [await film.add('text', 'A'), await film.add('text', 'B'), await film.add('text', 'C')]
  const anna = await film.add('image', 'Anna', '', 'z_image')
  const scene = await film.add('video', 'Scene', '', 'kling3_0')
  const portrait = await film.picture(anna, 'portrait.png')
  await film.act('link', { from: a, to: b })
  await film.act('link', { from: b, to: c })
  await film.act('link', { from: anna, to: scene, port: 'start_image' })
  const before = await core.snapshot()
  const link = (from: string, to: string, port?: string) => refused(core, 'link', { from, to, port })
  const put = (nodeId: string, port?: string) => refused(core, 'put_in_port', { nodeId, port, resultId: portrait })

  expect(await link(c, a)).toBe('"C" already gets something from "A", so this Link would make a loop.')
  expect(await link(a, a)).toBe('A Node cannot be linked to itself.')
  expect(await link(a, b)).toBe('"A" is already linked to "text" of "B".')
  expect(await link(a, scene, 'start_image')).toBe('"first frame" takes Image, and "A" gives Text.')
  expect(await link(anna, a)).toBe('A Text Node takes no Image input.')
  expect(await link(scene, anna)).toBe('Z Image takes no Video input.')
  expect(await link(a, anna, 'start_image')).toBe('Z Image has no "start_image" input.')
  expect(await link(elsewhere, a)).toBe('Only Nodes of the same Project can be linked.')
  expect(await link('gone', a)).toBe('This Node no longer exists.')
  expect(await put(anna)).toBe('Z Image takes no Image input.')
  expect(await put(scene, 'prompt')).toBe('"prompt" takes Text, and "portrait.png" is Image.')
  expect(await put(elsewhere)).toBe('This Result is in another Project.')
  expect(await refused(core, 'unlink', { ids: ['gone'] })).toBe('This Link no longer exists.')
  expect(await refused(core, 'take_out_of_port', { nodeId: scene, resultId: portrait, port: 'start_image' })).toBe('"portrait.png" is not in this Port.')
  expect(await core.snapshot()).toEqual(before)
})

it('refuses a Link or a text that would make the full text of a Node too long, also further down', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const [one, two] = [await film.add('text', 'One', 'x'.repeat(150_000)), await film.add('text', 'Two', 'y'.repeat(50_000))]
  const [both, anna] = [await film.add('text', 'Both'), await film.add('image', 'Anna', 'red coat')]
  await film.act('link', { from: one, to: both })
  await film.act('link', { from: two, to: both })
  await film.act('link', { from: both, to: anna })
  const REASON = 'The full text of "Anna", with what is passed down to it, would be longer than 250,000 characters. Shorten a text or remove a Link.'
  expect(await refused(core, 'link', { from: two, to: anna })).toBe(REASON)
  expect(await film.links()).toHaveLength(3)
  expect(await refused(core, 'write_text', { id: two, text: 'y'.repeat(99_995) })).toBe(REASON)
  expect((await film.node(two)).text).toHaveLength(50_000)
  await film.act('write_text', { id: one, text: 'short' })
  await film.act('link', { from: two, to: anna })
})
