import { z } from 'zod'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'
import { defineAction } from './action'

const id = z.string().describe('The id of the Model group.')
const name = z.string().trim().min(1, 'A Model group needs a name.')
const modelIds = z.array(z.string())
  .refine((ids) => new Set(ids).size === ids.length, 'A Model can be in a group only once.')
  .describe('The ids of its Models, in the order they are shown. Each at most once.')
const aspectRatio = z.string().regex(/^\d+:\d+$/, 'Write the format as width and height, such as 16:9.').nullable()
  .describe('The format used when a Model that offers it is chosen through this group, such as "16:9". null for none.')

async function existing(rows: RowStore, groupId: string) {
  const group = await rows.get('modelGroups', groupId)
  if (!group) throw new Refusal('This Model group no longer exists.')
  return group
}

export const createModelGroup = defineAction({
  name: 'create_model_group',
  description: 'Creates a Model group: a named list of favourite Models, shared by all Projects. Returns its id.',
  input: z.strictObject({ name, modelIds: modelIds.default([]), aspectRatio: aspectRatio.default(null) }),
  async run({ input, rows }) {
    const position = Math.max(-1, ...(await rows.all('modelGroups')).map((group) => group.position)) + 1
    const group = { id: crypto.randomUUID(), ...input, position }
    await rows.insert('modelGroups', group)
    return { summary: `create ${group.name}`, result: { id: group.id } }
  },
})

export const changeModelGroup = defineAction({
  name: 'change_model_group',
  description: 'Changes the name, the Models or the preferred format of a Model group. What is left out stays as it is.',
  input: z.strictObject({ id, name: name.optional(), modelIds: modelIds.optional(), aspectRatio: aspectRatio.optional() })
    .refine((change) => [change.name, change.modelIds, change.aspectRatio].some((value) => value !== undefined), 'Say what to change: the name, the Models or the format.'),
  async run({ input: { id: groupId, ...change }, rows }) {
    const group = await existing(rows, groupId)
    await rows.update('modelGroups', groupId, change)
    return { summary: `${change.name === undefined ? 'change' : 'rename'} ${group.name}` }
  },
})

export const deleteModelGroup = defineAction({
  name: 'delete_model_group',
  description: 'Deletes a Model group. Its Models stay available in the full list.',
  input: z.strictObject({ id }),
  async run({ input, rows }) {
    const group = await existing(rows, input.id)
    await rows.remove('modelGroups', group.id)
    return { summary: `delete ${group.name}` }
  },
})
