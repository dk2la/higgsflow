import { expect, it } from 'vitest'
import { sharedCore, startIn } from './helper'

const shared = sharedCore()

it('tells an Agent nothing about what was said in the chat, and gives it no way to say something there', async () => {
  const { core, film, agent } = await startIn(shared(), 'Film')
  const node = await film.add('text', 'Style', 'soft light')
  expect(await core.conversations.keep({ id: 'talk-1', projectId: film.id, program: 'claude', session: 'session-1' }, {
    id: 'message-1', text: 'Words for one Agent', nodes: [], sentAt: 0, answer: [{ kind: 'text', text: 'Words of one Agent' }], state: 'done',
    problem: null, until: null, notes: [], startsAnew: false,
  })).toBeNull()
  const { tools } = await agent.client.listTools()
  expect(tools.map(({ name }) => name).filter((name) => /chat|conversation|message/.test(name))).toEqual([])
  const inputs: Record<string, object> = { read_node: { id: node } }
  const answers = await Promise.all(tools.filter(({ annotations }) => annotations?.readOnlyHint)
    .map(async ({ name }) => (await agent.textOf(name, { ...inputs[name] })).text))
  expect(answers.join()).toContain('soft light')
  expect(answers.join()).not.toMatch(/one Agent|talk-1|message-1|session-1/)
})
