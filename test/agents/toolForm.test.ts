import { expect, it } from 'vitest'
import { z } from 'zod'
import { listActions, type ActionDescription } from '../../src/core'
import { actionTools } from '../../src/agents/actions'
import { TOOLS } from '../../src/agents/tools'
import { faultsOf } from './toolFaults'

it.each(TOOLS.map((tool) => [tool.name, tool] as const))('describes %s so that an Agent uses it correctly the first time', (_, tool) => {
  expect(faultsOf(tool)).toEqual([])
})

it('says what to do about a tool that is badly described', () => {
  const described = (name: string, description: string, input: z.ZodType) => faultsOf({ name, description, input: z.toJSONSchema(input, { io: 'input' }) })
  expect(described('set_mood', 'Sets the mood of a Node.', z.strictObject({ id: z.string().describe('The id of the Node.') }))).toEqual([])
  expect(described('setMood', '', z.object({ id: z.string(), moods: z.array(z.strictObject({ mood: z.string() })).describe('Which.') }))).toEqual([
    'Name it with lower case letters and underscores, at most 40 of them.',
    'Give it a `description` for Agents: whole sentences that say what it does, what it returns and when it is refused.',
    'Make its `input` a `z.strictObject`, so that a mistyped field is refused.',
    'Say what "id" is: add `.describe(\'…\')` to it in `input`.',
    'Say what "moods.mood" is: add `.describe(\'…\')` to it in `input`.',
  ])
  expect(described('set_mood', `${'Sets it. '.repeat(200)}`.trim(), z.union([z.strictObject({}), z.strictObject({})]))).toEqual([
    'Shorten its `description` to 1000 characters: programs cut longer ones off.',
    'Make its `input` a `z.strictObject`, so that a mistyped field is refused.',
  ])
})

it('has no tool that opens something in Blender or starts another program', () => {
  expect(TOOLS.filter((tool) => /blender|finder/i.test(JSON.stringify(tool)))).toEqual([])
  expect(listActions().filter((action) => /blender|finder/i.test(JSON.stringify(action)))).toEqual([])
})

it('has no tool for an Action that only the user may do', () => {
  const [first, ...others] = listActions() as [ActionDescription, ...ActionDescription[]]
  const tools = actionTools([{ ...first, userOnly: true }, ...others])
  expect(tools.map(({ name }) => name)).not.toContain(first.name)
  expect(JSON.stringify(tools.find(({ name }) => name === 'do_together')!.input)).not.toContain(first.name)
  expect(tools).toHaveLength(actionTools(listActions()).length - 1)
})

it('knows of every Action that names a file on this Mac, because the Agent in the chat gets none of them', () => {
  const named = listActions().filter(({ input }) => 'path' in (input as { properties: object }).properties)
  expect(named.length).toBeGreaterThan(0)
  expect(listActions().filter(({ usesFiles }) => usesFiles)).toEqual(named)
})
