import { expect, it, vi } from 'vitest'
import { nameInChat, type ChatProgram } from '../../src/shared/chat'
import { left, waits } from './asking'
import { AGENT, newDataFolder, newProject, openTestCore, testGenerator } from './helper'

/** The Agent of the chat, at work for one message. Each conversation has other messages, and all with the same program have its name. */
const chat = (message: string, program: ChatProgram = 'claude') => ({ kind: 'agent' as const, name: nameInChat(program), message })

/** A Project with a Budget and one Node for each name. */
async function filmWithBudget(credits: number, names: string[], folder?: string) {
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const film = await newProject(core)
  const nodes: Record<string, string> = {}
  for (const name of names) nodes[name] = await film.add('image', name, `${name} in the rain`)
  await film.act('set_budget', { id: film.id, credits })
  return { fake, core, film, generate: (message: string, name: string) => core.run(chat(message), 'generate', { id: nodes[name], credits: 2 }), nodes }
}

it('gives the chat the Budget of the Project, for every message and conversation, and also after a restart', async () => {
  const folder = await newDataFolder()
  const { fake, core, film, generate, nodes } = await filmWithBudget(9, ['Anna', 'Max', 'Tram', 'Fox', 'Rain'], folder)
  expect(await generate('message-1', 'Anna')).toMatchObject({ ok: true })
  expect(await generate('message-2', 'Max')).toMatchObject({ ok: true })
  expect(core.approvals()).toEqual([])
  expect(await left(core, film.id)).toBe(5)
  // It is not the chat's own: every Agent takes from the same.
  expect(await core.run(AGENT, 'generate', { id: nodes.Tram, credits: 2 })).toMatchObject({ ok: true })
  expect(await left(core, film.id)).toBe(3)
  // What was not sent by the time the app quits would go back to the Budget.
  await expect.poll(() => fake.followed).toHaveLength(3)
  await core.close()

  const again = await openTestCore(folder, { generator: testGenerator().generator })
  expect(await left(again, film.id)).toBe(3)
  // It makes no difference which program answers in the chat.
  expect(await again.run(chat('message-3', 'codex'), 'generate', { id: nodes.Fox, credits: 2 })).toMatchObject({ ok: true })
  expect(waits(await again.run(chat('message-3'), 'generate', { id: nodes.Rain, credits: 2 }))).toMatchObject({ credits: 2, message: 'message-3' })
  expect(await left(again, film.id)).toBe(1)
})

it('takes nothing from the Budget for what was stopped before it began, and gives nothing back for what had begun', async () => {
  const { fake, core, film, generate } = await filmWithBudget(10, ['Anna', 'Max', 'Tram'])
  expect(await generate('message-1', 'Anna')).toMatchObject({ ok: true })

  // Both wait for the price when one of the two conversations is stopped.
  const price = Promise.withResolvers<{ credits: number }>()
  fake.answers.price = () => price.promise
  const asked = fake.asked.length
  const [stopped, other] = [generate('message-1', 'Max'), generate('message-2', 'Tram')]
  await vi.waitFor(() => expect(fake.asked).toHaveLength(asked + 2))
  await core.stopAgent('Claude Code (chat)', 'message-1')
  expect(await stopped).toMatchObject({ ok: false, reason: expect.stringContaining('The user stopped you') })
  expect(await left(core, film.id)).toBe(8)
  price.resolve({ credits: 2 })
  expect(await other).toMatchObject({ ok: true })
  expect(await left(core, film.id)).toBe(6)

  // What had begun goes on, and still counts when it is over.
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  expect(await left(core, film.id)).toBe(6)
  // The next message needs no permission to go on.
  expect(await generate('message-3', 'Max')).toMatchObject({ ok: true })
  expect(await left(core, film.id)).toBe(4)
  expect(core.approvals()).toEqual([])
})
