import type { Tool } from '../../src/agents/tool'

interface Schema {
  type?: string
  description?: string
  additionalProperties?: unknown
  properties?: Record<string, Schema>
  items?: Schema
  anyOf?: Schema[]
}

/** The fields without a description, those inside lists and other fields included. */
function undescribed({ properties = {}, items, anyOf = [] }: Schema, path = ''): string[] {
  const inside = [...(items ? [items] : []), ...anyOf].flatMap((each) => undescribed(each, path))
  return [...inside, ...Object.entries(properties).flatMap(([name, field]) => {
    const here = `${path}${name}`
    return [...(field.description ? [] : [here]), ...undescribed(field, `${here}.`)]
  })]
}

/** What an Agent could stumble over in a tool, each as what to do about it. An Action describes its tool itself, in `src/core/actions`. */
export function faultsOf({ name, description, input }: Pick<Tool, 'name' | 'description' | 'input'>): string[] {
  const schema = input as Schema
  return [
    // Programs put the name of the server before it, and allow 64 characters in all.
    ...(/^[a-z][a-z_]{0,39}$/.test(name) ? [] : ['Name it with lower case letters and underscores, at most 40 of them.']),
    ...(/^[A-Z].+[.]$/s.test(description) ? [] : ['Give it a `description` for Agents: whole sentences that say what it does, what it returns and when it is refused.']),
    ...(description.length <= 1000 ? [] : ['Shorten its `description` to 1000 characters: programs cut longer ones off.']),
    ...(schema.type === 'object' && schema.additionalProperties === false ? [] : ['Make its `input` a `z.strictObject`, so that a mistyped field is refused.']),
    ...undescribed(schema).map((field) => `Say what "${field}" is: add \`.describe('…')\` to it in \`input\`.`),
  ]
}
