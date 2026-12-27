import type { Transaction } from '@electric-sql/pglite'
import type { ModelGroup } from '../shared/types'
import { addExample } from './example'
import type { RowStore } from './rows'

/** The same as in the prototype, ids included, so that the import knows them (`prototype.ts`). */
export const GROUPS: ModelGroup[] = [
  { id: 'images', name: 'Image gens', modelIds: ['gpt_image_2_5', 'z_image', 'nano_banana_pro'], aspectRatio: null },
  { id: 'anime', name: 'Anime image gens', modelIds: [], aspectRatio: '9:16' },
  { id: 'videos', name: 'Video gens', modelIds: ['seedance_2_0', 'kling3_0', 'veo3_1'], aspectRatio: null },
  { id: 'sound', name: 'Music and voice', modelIds: ['sonilo_music', 'seed_audio'], aspectRatio: null },
  { id: '3d', name: '3D', modelIds: ['image_to_3d', 'tripo_3d'], aspectRatio: null },
]

/** What a new database holds. Nobody did this, so it is not in the Activity and cannot be undone. */
export async function fillNewDatabase(rows: RowStore, sql: Transaction): Promise<void> {
  for (const [position, group] of GROUPS.entries()) await rows.insert('modelGroups', { ...group, position })
  await addExample(rows, sql)
}
