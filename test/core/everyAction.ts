import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import type { Core, CoreOptions } from '../../src/core'
import type { ActionInputs } from '../../src/core/actions'
import { recordedModel } from '../standIn'
import { emptyFolder, GLB, pictureFile, testGenerator, testPictures, videoFile } from './helper'
import { generateGivenUp, generateUnclear } from './unclearNode'
import { rowsOf, type fullProject } from './undoing'

/** What the tests share that go through every Action. */

export type Full = Awaited<ReturnType<typeof fullProject>> & { core: Core; fake: ReturnType<typeof testGenerator> }

/** Reads what these Models take. Remembering it is not part of an Action. */
const areKnown = (core: Core, ...ids: string[]) => Promise.all(ids.map((id) => core.describeModel(id)))

/** For every Action, what to do with it. A new Action needs a case here. */
export const CASES: { [Name in keyof ActionInputs]: (full: Full) => ActionInputs[Name] | Promise<ActionInputs[Name]> } = {
  create_project: () => ({ name: 'Another' }),
  export_project: async ({ film }) => ({ id: film.id, path: join(await emptyFolder(), 'Film.higgsflow') }),
  import_project: async ({ film }) => {
    const path = join(await emptyFolder(), 'Film.higgsflow')
    await film.act('export_project', { id: film.id, path })
    return { path }
  },
  rename_project: ({ film }) => ({ id: film.id, name: 'Renamed' }),
  set_budget: ({ film }) => ({ id: film.id, credits: 50 }),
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
  upscale_result: async ({ core, film, anna }) => {
    await areKnown(core, 'topaz_image', 'bytedance_image_upscale')
    const { id } = await film.act('add_file', { nodeId: anna, path: await videoFile('fox.png', 'fox.png') })
    return { id, times: 2, credits: 2 }
  },
  remove_background: async ({ core, portrait }) => {
    await areKnown(core, 'image_background_remover')
    return { id: portrait, credits: 2 }
  },
  answer_unclear_job: async ({ core, fake, film, anna }) => {
    await generateUnclear(core, fake, film, anna)
    return { id: (await rowsOf(core)).jobs[0]!.id, higgsfieldId: null }
  },
  fetch_again: async ({ core, fake, film, anna }) => ({ id: await generateGivenUp(core, fake, film, anna) }),
  create_model_group: () => ({ name: 'Clips', modelIds: ['kling3_0'], aspectRatio: '9:16' }),
  change_model_group: () => ({ id: 'videos', name: 'Clips', modelIds: ['kling3_0'], aspectRatio: '9:16' }),
  delete_model_group: () => ({ id: 'videos' }),
}

/** What a core needs so that each of them can be done. */
export function forEveryAction() {
  const fake = testGenerator()
  const options: CoreOptions = {
    generator: fake.generator,
    pictures: testPictures().pictures,
    models: { list: () => Promise.reject(new Error('offline')), get: async (id: string) => recordedModel(id) },
    voices: async () => ['alder', 'birch'].map((id) => ({ id, name: id, type: 'preset', example: null })),
    moveToTrash: (path: string) => rename(path, `${path} in the Trash`),
  }
  return { fake, options }
}
