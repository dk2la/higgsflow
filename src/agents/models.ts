import { z } from 'zod'
import { Refusal } from '../core'
import type { Rows, Snapshot } from '../shared/changes'
import { modeOfPorts, unsupportedNeed } from '../shared/combinations'
import { settingParams, takesVoice } from '../shared/params'
import { modelPorts } from '../shared/ports'
import { KINDS, type MediaKind, type Param } from '../shared/types'
import { portsOf } from './board'
import { bytesOf, listed, MOST_BYTES, named, nameOf, Room, shorten } from './size'
import { defineReading, findsIn, goOnFrom } from './tool'

type Group = Rows['modelGroups']
type KnownModel = Rows['models']

const MEDIA_KINDS = KINDS.filter((kind): kind is MediaKind => kind !== 'text')

/** Those of the user's Model groups first, in the order they have there, as where the user chooses one. */
function favouritesFirst({ models, modelGroups }: Snapshot['rows']): KnownModel[] {
  const offered = new Map(models.filter((model) => model.listed).map((model) => [model.id, model]))
  const favourites = modelGroups.flatMap(({ modelIds }) => modelIds.flatMap((id) => offered.get(id) ?? []))
  return [...new Set([...favourites, ...offered.values()])]
}

const headOf = ({ id, name, kind, listed: offered }: KnownModel, groups: Group[]) => ({
  id: shorten(id, 120), name: nameOf({ name }), kind, ...(!offered && { notOffered: true }),
  ...listed('groups', groups.filter(({ modelIds }) => modelIds.includes(id)), 500, nameOf),
})

export const searchModels = defineReading({
  name: 'search_models',
  description: 'Finds Models by what they make and by words in their names. Those in a Model group come first and name their groups: the user put them there because they like them. read_model tells what one takes.',
  input: z.strictObject({
    kind: z.enum(MEDIA_KINDS).optional().describe('What it makes. Left out, all kinds.'),
    words: z.string().optional().describe('Words that all have to be in its name or id, such as "kling 3". Left out, all Models.'),
    from: goOnFrom.optional(),
  }),
  async read({ kind, words, from }, core) {
    const { rows } = await core.snapshot()
    const isFound = findsIn(words)
    const found = favouritesFirst(rows).filter((model) => (!kind || model.kind === kind) && isFound(`${model.name} ${model.id}`))
    const { shown: models, next } = new Room(MOST_BYTES - 500).fill(found, (model) => headOf(model, rows.modelGroups), from)
    return { models, ...(next !== null && { more: `${found.length - next} of ${found.length} Models are missing here. Ask again with from ${next}.` }) }
  },
})

/** `isAutomatic` is for a mode that HiggsFlow chooses. Higgsfield may require it, but an Agent need not set it. */
const settingOf = ({ name, type, default: usual, required, enum: values = [] }: Param, isAutomatic: boolean) => ({
  name: shorten(name, 120), type: shorten(type, 120), default: typeof usual === 'string' ? shorten(usual, 200) : usual,
  ...listed('values', values, 2000, (value) => (typeof value === 'string' ? shorten(value, 200) : value)),
  ...(isAutomatic ? { automatic: 'Unless it is set, HiggsFlow picks the one that fits what is in the Ports.' } : required && { required: true }),
})

export const readModel = defineReading({
  name: 'read_model',
  description: 'Tells what one Model takes: the Ports it gives a Node, its settings with their defaults and the values they may have, and the rules they have to follow together. "voice" is there if it speaks with a voice of search_voices, which choose_voice sets: "required", or "possible" if it can do without. "cannotGenerate" is there if it needs something HiggsFlow does not support.',
  input: z.strictObject({ id: z.string().describe('The id of the Model.'), from: goOnFrom.optional() }),
  async read({ id, from }, core) {
    const model = await core.describeModel(id)
    const { rows } = await core.snapshot()
    const known = rows.models.find((each) => each.id === id)
    if (!known) throw new Refusal('HiggsFlow knows no Model with this id. search_models gives the ids.')
    if (!model) throw new Refusal('What this Model takes could not be read from Higgsfield. Try again later.')
    const voice = takesVoice(model)
    const never = unsupportedNeed(model, Object.fromEntries(model.params.map((param) => [param.name, param.default])))
    const head = {
      ...headOf(known, rows.modelGroups),
      ports: portsOf(modelPorts(model)),
      ...(voice && { voice: voice === 'needed' ? 'required' : voice }),
      ...(never && { cannotGenerate: shorten(never, 600) }),
    }
    const automatic = modeOfPorts(model)?.name
    const things = [...settingParams(model).map((setting) => ({ setting, rule: null })), ...model.rules.map((rule) => ({ setting: null, rule }))]
    const { shown, next } = new Room(MOST_BYTES - bytesOf(head) - 500)
      .fill(things, ({ setting, rule }) => (setting ? { setting: settingOf(setting, setting.name === automatic) } : { rule: shorten(rule!.message, 600) }), from)
    const settings = shown.flatMap((each) => ('setting' in each ? [each.setting] : []))
    const rules = shown.flatMap((each) => ('rule' in each ? [each.rule] : []))
    return {
      ...head, ...(settings.length && { settings }), ...(rules.length && { rules }),
      ...(next !== null && { more: `${things.length - next} of ${things.length} settings and rules are missing here. Ask again with from ${next}.` }),
    }
  },
})

export const readModelGroups = defineReading({
  name: 'read_model_groups',
  description: 'Reads the Model groups: lists of favourite Models that the user made for all Projects. "aspectRatio" is the format to use with a Model chosen from the group, if the Model offers it.',
  input: z.strictObject({ from: goOnFrom.optional() }),
  async read({ from }, core) {
    const { rows: { models, modelGroups } } = await core.snapshot()
    const known = new Map(models.map((model) => [model.id, model]))
    // Also those Higgsfield offers no more: whoever changes the Models of a group has to give all of them again.
    const describe = (id: string) => {
      const model = known.get(id)
      return model ? { ...named(model), kind: model.kind, ...(!model.listed && { notOffered: true }) } : { id: shorten(id, 120), notOffered: true }
    }
    const { shown: groups, next } = new Room(MOST_BYTES - 500).fill(modelGroups, (group) => ({
      ...named(group), aspectRatio: group.aspectRatio, ...(group.modelIds.length ? listed('models', group.modelIds, 20_000, describe) : { models: [] }),
    }), from)
    return { groups, ...(next !== null && { more: `${modelGroups.length - next} of ${modelGroups.length} Model groups are missing here. Ask again with from ${next}.` }) }
  },
})
