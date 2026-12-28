import type { Transaction } from '@electric-sql/pglite'
import type { Rows } from '../shared/changes'
import { EXAMPLE_ID } from '../shared/example'
import { fakePicture } from '../shared/fake'
import type { Kind, Result } from '../shared/types'
import { addToMove } from './oldPictures'
import type { RowStore } from './rows'

/**
 * The Project there is on the first start: two characters, a scenario and a scene made from them. The ids are those of the
 * prototype's example, so that the import can put a changed one in its place (`prototype.ts`).
 */
export async function addExample(rows: RowStore, sql: Transaction): Promise<void> {
  const projectId = EXAMPLE_ID
  const node = async (id: string, kind: Kind, name: string, x: number, y: number, text: string, more: Partial<Rows['nodes']> = {}) =>
    rows.insert('nodes', {
      id, projectId, kind, name, text, x, y, modelId: null, settings: {}, voice: null, variants: 1, ...more, position: await rows.nextPosition(),
    })
  const link = async (id: string, from: string, to: string, port: string) =>
    rows.insert('links', { id, projectId, from, to, port, position: await rows.nextPosition() })
  const portrait = async (id: string, nodeId: string, name: string, seed: number, status: Result['status']) => {
    await rows.insert('results', {
      id, projectId, nodeId, kind: 'image', status, origin: 'file', name, seed, prompt: '', modelId: null,
      modelName: 'GPT Image 2.5', settings: null, runId: null, jobId: null, practice: true, credits: 0, madeFrom: null, cameFrom: null,
      createdAt: 0, file: null, parts: [], position: await rows.nextPosition(),
    })
    await addToMove(sql, id, fakePicture('image', seed, name, '1:1'))
  }

  await rows.insert('projects', { id: projectId, name: 'Example: rainy city', budget: null, position: await rows.nextPosition() })
  await node('characters', 'text', 'Characters', 0, 0, 'Realistic, soft evening light, same film look for everyone.')
  await node('anna', 'image', 'Anna', 340, -260, 'Anna, 28, short dark hair, red raincoat.', { modelId: 'gpt_image_2_5', variants: 2 })
  await node('max', 'image', 'Max', 340, 400, 'Max, 35, beard, grey hoodie, headphones.', { modelId: 'gpt_image_2_5' })
  await node('scenario', 'text', 'Scenario', 0, 420, 'Anna runs for the last tram in the rain. Max holds the door open for her.')
  await node('scene', 'video', 'Scene 1', 720, 130, 'Slow camera push along the platform.', { modelId: 'seedance_2_0' })
  await link('l1', 'characters', 'anna', 'prompt')
  await link('l2', 'characters', 'max', 'prompt')
  await link('l3', 'scenario', 'scene', 'prompt')
  await link('l4', 'anna', 'scene', 'image_references')
  await link('l5', 'max', 'scene', 'image_references')
  await portrait('anna-1', 'anna', 'Anna', 7, 'kept')
  await portrait('anna-2', 'anna', 'Anna', 23, 'new')
  await portrait('max-1', 'max', 'Max', 12, 'new')
}
