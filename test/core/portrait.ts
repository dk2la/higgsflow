import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { Refusal, type CoreOptions } from '../../src/core'
import type { Rows } from '../../src/shared/changes'
import { recordedModel } from '../standIn'
import { newDataFolder, newProject, openTestCore, testGenerator } from './helper'

/** What the tests share in which a Result is upscaled or loses its background. */

export const UPSCALERS = ['topaz_image', 'bytedance_image_upscale', 'topaz_video', 'bytedance_video_upscale']
export const OFFERED = [...UPSCALERS, 'image_background_remover', 'video_background_remover', 'gpt_image_2_5', 'kling3_0']
/** A picture of 160 × 100. */
export const FOX = join(import.meta.dirname, '..', 'media', 'fox.png')

/** A Project with a Node, Anna, and a Higgsfield that offers these Models. Topaz names no price, as in life. */
export async function filmWithAnna({ offered = OFFERED, folder, ...options }: CoreOptions & { offered?: string[]; folder?: string } = {}) {
  const fake = testGenerator()
  fake.answers.price = async ({ model }) => {
    if (model.id.startsWith('topaz')) throw new Refusal('Higgsfield names no price for this model.')
    return { credits: model.id.includes('background') ? 1 : 2 }
  }
  const core = await openTestCore(folder ?? await newDataFolder(), {
    generator: fake.generator, models: { list: async () => offered.map(recordedModel), get: async (id) => recordedModel(id) }, ...options,
  })
  await core.refreshModels()
  const project = await newProject(core)
  const anna = await project.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const own = <Row extends { projectId: string }>(rows: Row[]) => rows.filter(({ projectId }) => projectId === project.id)
  const results = async () => own((await core.snapshot()).rows.results)
  return {
    fake, core, project, anna, results,
    runs: async () => own((await core.snapshot()).rows.runs),
    /** Generates a picture on Anna. */
    async portrait(): Promise<Rows['results']> {
      await project.generate(anna)
      await fake.finish('Anna', (await readFile(FOX)).toString('hex').replace(/../g, '%$&'))
      return (await this.arrived(1))[0]!
    },
    /** Waits until this many Results are there, and gives them. */
    arrived: (count: number) => vi.waitFor(async () => {
      const all = await results()
      expect(all).toHaveLength(count)
      return all
    }),
  }
}
