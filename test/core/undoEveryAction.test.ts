import { join } from 'node:path'
import { rename } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { listActions, type Core } from '../../src/core'
import type { ActionInputs } from '../../src/core/actions'
import { AGENT, emptyFolder, GLB, newDataFolder, openTestCore, pictureFile, testGenerator, testPictures, USER, videoFile } from './helper'
import { recordedModel } from '../standIn'
import { fullProject, next, redo, rowsOf, undo } from './undoing'
import { generateUnclear } from './unclearNode'

type Full = Awaited<ReturnType<typeof fullProject>> & { core: Core; fake: ReturnType<typeof testGenerator> }

/** For every Action, what to do with it. A new Action needs a case here. */
const CASES: { [Name in keyof ActionInputs]: (full: Full) => ActionInputs[Name] | Promise<ActionInputs[Name]> } = {
  create_project: () => ({ name: 'Another' }),
  export_project: async ({ film }) => ({ id: film.id, path: join(await emptyFolder(), 'Film.higgsflow') }),
  import_project: async ({ film }) => {
    const path = join(await emptyFolder(), 'Film.higgsflow')
    await film.act('export_project', { id: film.id, path })
    return { path }
  },
  rename_project: ({ film }) => ({ id: film.id, name: 'Renamed' }),
  delete_project: ({ film }) => ({ id: film.id }),
  add_node: ({ film }) => ({ projectId: film.id, kind: 'image', x: 5, y: 6 }),
  move_nodes: ({ anna, scene }) => ({ nodes: [{ id: anna, x: 100, y: -20.5 }, { id: scene, x: 7, y: 8 }] }),
  rename_node: ({ anna }) => ({ id: anna, name: 'Hanna' }),
  duplicate_node: ({ scene }) => ({ id: scene }),
  delete_nodes: ({ anna, scene }) => ({ ids: [anna, scene] }),
  write_text: ({ text }) => ({ id: text, text: 'snow' }),
  choose_model: ({ anna }) => ({ id: anna, modelId: 'z_image', groupId: 'anime' }),
  change_setting: ({ anna }) => ({ id: anna, name: 'aspect_ratio', value: '16:9' }),
  choose_voice: async ({ film }) => {
    const id = await film.add('audio', 'Line', 'Hello', 'qwen_audio_tts')
    // It was used before, or what is remembered of that would differ after undo.
    for (const voiceId of ['alder', 'birch']) await film.act('choose_voice', { id, voiceId })
    return { id, voiceId: 'alder' }
  },
  change_variants: ({ anna }) => ({ id: anna, variants: 3 }),
  link: ({ max, scene }) => ({ from: max, to: scene, port: 'end_image' }),
  unlink: ({ link }) => ({ ids: [link] }),
  put_in_port: ({ scene, second }) => ({ nodeId: scene, resultId: second, port: 'start_image' }),
  take_out_of_port: ({ scene, portrait }) => ({ nodeId: scene, resultId: portrait, port: 'end_image' }),
  add_file: async ({ scene }) => ({ nodeId: scene, port: 'start_image', path: await pictureFile('own.png') }),
  keep_result: async ({ film, portrait }) => { await film.act('trash_result', { id: portrait }); return { id: portrait } },
  trash_result: ({ portrait }) => ({ id: portrait }),
  restore_result: ({ portrait }) => ({ id: portrait }),
  put_result_on_board: ({ portrait }) => ({ id: portrait, x: 1, y: 2 }),
  save_frame: async ({ film }) => {
    const { id } = await film.act('add_file', { nodeId: await film.add('video', 'Take'), path: await videoFile('rain.mp4') })
    return { resultId: id, moment: 2 }
  },
  save_view: async ({ film }) => {
    const { id } = await film.act('add_file', { nodeId: await film.add('3d', 'Dragon'), path: await pictureFile('dragon.glb', GLB) })
    return { resultId: id, view: { turn: 90 } }
  },
  generate: ({ anna }) => ({ id: anna, credits: 2 }),
  answer_unclear_job: async ({ core, fake, film, anna }) => {
    await generateUnclear(core, fake, film, anna)
    return { id: (await rowsOf(core)).jobs[0]!.id, higgsfieldId: null }
  },
  create_model_group: () => ({ name: 'Clips', modelIds: ['kling3_0'], aspectRatio: '9:16' }),
  change_model_group: () => ({ id: 'videos', name: 'Clips', modelIds: ['kling3_0'], aspectRatio: '9:16' }),
  delete_model_group: () => ({ id: 'videos' }),
}

it.each(listActions())('asks before an Agent does $name if that spends Credits or deletes a Project, and takes back and brings back exactly what it changed, or leaves it alone', async ({ name, undoable, needsApproval, userOnly }) => {
  const prepare = CASES[name as keyof typeof CASES]
  expect(prepare, `Add a case for "${name}" to CASES`).toBeDefined()
  const folder = await newDataFolder()
  const fake = testGenerator()
  const options = {
    generator: fake.generator,
    pictures: testPictures().pictures,
    models: { list: () => Promise.reject(new Error('offline')), get: async (id: string) => recordedModel(id) },
    voices: async () => ['alder', 'birch'].map((id) => ({ id, name: id, type: 'preset', example: null })),
    moveToTrash: (path: string) => rename(path, `${path} in the Trash`),
  }
  let core = await openTestCore(folder, options)
  await core.refreshVoices()
  const full = { ...(await fullProject(core)), core, fake }
  const input = await prepare(full)
  const [before, waiting] = [await rowsOf(core), await next(core, full.film.id)]
  const outcome = await core.run(userOnly ? USER : AGENT, name, input)
  const approval = outcome.ok ? undefined : outcome.approval
  if (approval) {
    expect([await rowsOf(core), fake.sent]).toEqual([before, []])
    expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
  } else expect(outcome).toMatchObject({ ok: true })
  const after = await rowsOf(core)
  if (name === 'export_project') expect(after).toEqual(before)
  else expect(after).not.toEqual(before)
  const [spends, deletes] = [after.runs.some(({ state }) => state === 'running'), after.projects.length < before.projects.length]
  expect(needsApproval, `Give "${name}" the \`needsApproval\` that fits: Agents may not do such a thing by themselves`)
    .toBe(spends ? 'credits' : deletes ? 'deletion' : undefined)
  expect(approval !== undefined, `An Agent did "${name}" without asking the user, or asked for nothing`).toBe(!userOnly && (spends || deletes))
  if (!undoable) {
    // Nothing can be undone in a Project that is gone.
    expect(await next(core, full.film.id)).toEqual(name === 'delete_project' ? [null, null] : waiting)
    return
  }
  const [entry] = await core.activity(1)
  const { projectId, summary } = entry!
  expect(await next(core, projectId)).toEqual([summary, null])
  await undo(core, projectId)
  expect(await rowsOf(core)).toEqual(before)
  await core.close()
  core = await openTestCore(folder, options)
  expect((await next(core, projectId))[1]).toBe(summary)
  await redo(core, projectId)
  expect(await rowsOf(core)).toEqual(after)
  await undo(core, projectId)
  expect(await rowsOf(core)).toEqual(before)
})
