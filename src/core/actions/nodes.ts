import { z } from 'zod'
import { LONGEST_TEXT } from '../../shared/board'
import type { Rows } from '../../shared/changes'
import { hasOwnVoices, label, settingParams, takesVoice } from '../../shared/params'
import { KINDS, type Param, type Setting } from '../../shared/types'
import { missingVoice } from '../../shared/voices'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'
import { defineAction } from './action'
import { countOf, existing, idFor, KIND_NAMES, modelOf, nameOf, needShortTexts, newId, nodeId, x, y } from './board'

const ids = z.array(z.string()).min(1, 'Say which Nodes.').describe('The ids of the Nodes.')

/** The media Node, or a refusal for a Text Node. */
async function mediaNode(rows: RowStore, id: string): Promise<Rows['nodes']> {
  const node = await existing(rows, 'nodes', id)
  if (node.kind === 'text') throw new Refusal('A Text Node has no Model and no settings.')
  return node
}

const named = (nodes: Rows['nodes'][]) => (nodes.length === 1 ? nameOf(nodes[0]!) : countOf(nodes.length, 'Node'))

export const addNode = defineAction({
  name: 'add_node',
  description: 'Adds a Node to the Board of a Project. A media Node starts with the first Model of its kind in the Model groups. Returns its id.',
  input: z.strictObject({
    id: newId, projectId: z.string().describe('The id of the Project.'),
    kind: z.enum(KINDS).describe('A Text Node holds text and passes it down. The others are media Nodes: they generate and hold files of their kind.'),
    name: z.string().optional().describe('Left out, it is named after its kind.'), x, y,
  }),
  async run({ input: { id: chosen, projectId, kind, name = KIND_NAMES[kind], x, y }, rows, models }) {
    await existing(rows, 'projects', projectId)
    const node: Rows['nodes'] = {
      id: await idFor(rows, 'nodes', chosen), projectId, kind, name, text: '', modelId: await models.favourite(kind),
      settings: {}, voice: null, variants: 1, x, y, position: await rows.nextPosition(),
    }
    await rows.insert('nodes', node)
    return { summary: `add ${nameOf(node)}`, result: { id: node.id } }
  },
})

export const moveNodes = defineAction({
  name: 'move_nodes',
  description: 'Moves Nodes to other places on their Board.',
  input: z.strictObject({ nodes: z.array(z.strictObject({ id: nodeId, x, y })).min(1, 'Say which Nodes.').describe('The Nodes, each with its new place.') }),
  async run({ input, rows }) {
    const moved = new Map<string, Rows['nodes']>()
    for (const { id, x, y } of input.nodes) {
      moved.set(id, await existing(rows, 'nodes', id))
      await rows.update('nodes', id, { x, y })
    }
    return { summary: `move ${named([...moved.values()])}` }
  },
})

export const renameNode = defineAction({
  name: 'rename_node',
  description: 'Renames a Node.',
  input: z.strictObject({ id: nodeId, name: z.string().describe('The new name.') }),
  async run({ input, rows }) {
    const node = await existing(rows, 'nodes', input.id)
    await rows.update('nodes', node.id, { name: input.name })
    return { summary: `rename ${nameOf(node)}`, field: `name of ${node.id}` }
  },
})

export const duplicateNode = defineAction({
  name: 'duplicate_node',
  description: 'Copies a Node with its text, Model and settings, the Links into it and the Assets in its Ports, but not its Results. Returns the id of the copy.',
  input: z.strictObject({ id: nodeId, newId }),
  async run({ input, rows }) {
    const node = await existing(rows, 'nodes', input.id)
    const { projectId } = node
    const id = await idFor(rows, 'nodes', input.newId)
    await rows.insert('nodes', {
      ...node, id, name: `${node.name} copy`, x: node.x + 40, y: node.y + 40, position: await rows.nextPosition(),
    })
    for (const link of await rows.all('links', { projectId, to: node.id })) {
      await rows.insert('links', { ...link, id: crypto.randomUUID(), to: id, position: await rows.nextPosition() })
    }
    for (const attached of await rows.all('attachedAssets', { projectId, nodeId: node.id })) {
      await rows.insert('attachedAssets', { ...attached, id: crypto.randomUUID(), nodeId: id, position: await rows.nextPosition() })
    }
    return { summary: `duplicate ${nameOf(node)}`, result: { id } }
  },
})

export const deleteNodes = defineAction({
  name: 'delete_nodes',
  description: 'Deletes Nodes with their Links. Their Assets stay in the Project, and Results not decided about go to the Trash.',
  input: z.strictObject({ ids }),
  async run({ input, rows }) {
    const deleted: Rows['nodes'][] = []
    for (const id of new Set(input.ids)) {
      const node = await existing(rows, 'nodes', id)
      const { projectId } = node
      const links = [...(await rows.all('links', { projectId, from: id })), ...(await rows.all('links', { projectId, to: id }))]
      for (const link of links) await rows.remove('links', link.id)
      for (const attached of await rows.all('attachedAssets', { projectId, nodeId: id })) await rows.remove('attachedAssets', attached.id)
      for (const result of await rows.all('results', { projectId, nodeId: id, status: 'new' })) {
        await rows.update('results', result.id, { status: 'trashed' })
      }
      await rows.remove('nodes', id)
      deleted.push(node)
    }
    return { summary: `delete ${named(deleted)}` }
  },
})

export const writeText = defineAction({
  name: 'write_text',
  description: `Replaces the text of a Text Node, or the own prompt of a media Node. Text passed down by Links comes before it. No Node may get more than ${LONGEST_TEXT} characters in all.`,
  input: z.strictObject({ id: nodeId, text: z.string().describe('The whole new text, not only what is added.') }),
  async run({ input, rows }) {
    const node = await existing(rows, 'nodes', input.id)
    if (input.text.length > node.text.length) {
      const { projectId } = node
      const [nodes, links] = [await rows.all('nodes', { projectId }), await rows.all('links', { projectId })]
      needShortTexts({ nodes, links }, { nodes: nodes.map((each) => (each.id === node.id ? { ...each, text: input.text } : each)), links })
    }
    await rows.update('nodes', node.id, { text: input.text })
    return { summary: `change the text of ${nameOf(node)}`, field: `text of ${node.id}` }
  },
})

export const chooseModel = defineAction({
  name: 'choose_model',
  description: 'Chooses the Model of a media Node. Its settings start again from the defaults of the Model. Links and Assets stay, also those the Model cannot use, and so does the voice.',
  input: z.strictObject({
    id: nodeId, modelId: z.string().describe('The id of a Model that makes what the Node is for.'),
    groupId: z.string().optional().describe('The Model group it was chosen from. Its preferred format is used if the Model offers it.'),
  }),
  async run({ input: { id, modelId, groupId }, rows, models }) {
    const node = await mediaNode(rows, id)
    const model = (await models.find(modelId)) ?? (await models.describe(modelId))
    if (!model) throw new Refusal(`The Model "${modelId}" is not known. Check its name and your connection.`)
    if (model.kind !== node.kind) {
      throw new Refusal(`${model.name} is for ${KIND_NAMES[model.kind]} Nodes, and "${nameOf(node)}" is ${node.kind === 'image' || node.kind === 'audio' ? 'an' : 'a'} ${KIND_NAMES[node.kind]} Node.`)
    }
    const settings: Record<string, Setting> = {}
    const format = groupId === undefined ? null : (await existing(rows, 'modelGroups', groupId)).aspectRatio
    if (format) {
      const offered = (await models.describe(modelId))?.params.find((param) => param.name === 'aspect_ratio')?.enum
      if (offered?.includes(format)) settings.aspect_ratio = format
    }
    await rows.update('nodes', id, { modelId, settings })
    return { summary: `change the Model of ${nameOf(node)}` }
  },
})

/** Why the Model does not take this value, or `null` if it does. */
function wrongValue(param: Param, value: Setting): string | null {
  const name = `"${label(param.name)}"`
  if (param.enum) return param.enum.some((option) => option === value) ? null : `${name} must be one of: ${param.enum.join(', ')}.`
  if (param.type.startsWith('boolean')) return typeof value === 'boolean' ? null : `${name} must be true or false.`
  if (param.type.startsWith('integer')) return Number.isInteger(value) ? null : `${name} must be a whole number.`
  if (param.type.startsWith('number')) return typeof value === 'number' ? null : `${name} must be a number.`
  return typeof value === 'string' ? null : `${name} must be text.`
}

export const changeSetting = defineAction({
  name: 'change_setting',
  description: 'Changes one setting of a media Node. Which there are depends on its Model. The voice is chosen with choose_voice, unless the Model has a setting called "voice".',
  input: z.strictObject({
    id: nodeId, name: z.string().describe('The name of the setting as the Model has it, such as "aspect_ratio".'),
    value: z.union([z.string(), z.number(), z.boolean()], 'A setting is text, a number, or true or false.').nullable()
      .describe('null goes back to the default of the Model. A mode that depends on the Ports then follows them again.'),
  }),
  async run({ input: { id, name, value }, rows, models }) {
    const node = await mediaNode(rows, id)
    const model = await modelOf(models, node)
    const param = settingParams(model).find((each) => each.name === name)
    if (!param) throw new Refusal(`${model.name} has no setting called "${label(name)}".`)
    const { [name]: _, ...settings } = node.settings
    if (value !== null) {
      const wrong = wrongValue(param, value)
      if (wrong) throw new Refusal(wrong)
      settings[name] = value
    }
    await rows.update('nodes', id, { settings })
    return { summary: `change the ${label(name)} of ${nameOf(node)}`, field: `setting ${name} of ${id}` }
  },
})

export const chooseVoice = defineAction({
  name: 'choose_voice',
  description: 'Chooses who speaks the text of a media Node: a voice built into Higgsfield, or one the user cloned there. It is refused if the Model takes no voice, if the Model has voices of its own, which are chosen in its setting "voice", and if Higgsfield does not list the voice.',
  input: z.strictObject({
    id: nodeId,
    voiceId: z.string().nullable().describe('The id of a voice that Higgsfield lists. null takes the voice away.'),
  }),
  async run({ input: { id, voiceId }, rows, models, now }) {
    const node = await mediaNode(rows, id)
    if (voiceId === null) {
      await rows.update('nodes', id, { voice: null })
      return { summary: `take the voice away from ${nameOf(node)}` }
    }
    const model = await modelOf(models, node)
    if (!takesVoice(model)) {
      throw new Refusal(hasOwnVoices(model) ? `${model.name} has voices of its own. Choose one in its setting "voice".` : `${model.name} has no voice to choose.`)
    }
    const voice = await rows.get('voices', voiceId)
    if (!voice) throw new Refusal('This voice is not known. Choose one that Higgsfield lists.')
    if (!voice.listed) throw new Refusal(missingVoice(voice, [voice]))
    await rows.update('nodes', id, { voice: { id: voice.id, name: voice.name, type: voice.type } })
    await rows.update('voices', voice.id, { usedAt: now })
    return { summary: `change the voice of ${nameOf(node)}` }
  },
})

const HOW_MANY = 'A Node can make 1 to 4 variants at once.'
export const changeVariants = defineAction({
  name: 'change_variants',
  description: 'Changes how many Results one press of Generate on a media Node asks for.',
  input: z.strictObject({ id: nodeId, variants: z.int(HOW_MANY).min(1, HOW_MANY).max(4, HOW_MANY).describe('How many Results, from 1 to 4.') }),
  async run({ input: { id, variants }, rows }) {
    const node = await mediaNode(rows, id)
    await rows.update('nodes', id, { variants })
    return { summary: `change the variants of ${nameOf(node)}`, field: `variants of ${id}` }
  },
})
