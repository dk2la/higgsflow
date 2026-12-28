import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import type { Core } from '../../src/core'
import { stepsOf, type ActingAgent, type Actor, type Part } from '../../src/shared/changes'
import { nameInChat, type ChatMessage, type ChatProgram } from '../../src/shared/chat'
import { AGENT, newProject, NOON, USER } from './helper'

/** What the tests of undo share. */

export const rowsOf = async (core: Core) => (await core.snapshot()).rows
/** What would be undone and redone in a Project, or with `null` in the Model groups. */
export async function next(core: Core, projectId: string | null) {
  const steps = stepsOf((await core.snapshot()).steps, projectId)
  return [steps.undo?.summary ?? null, steps.redo?.summary ?? null]
}
export async function undo(core: Core, projectId: string | null, actor = USER) {
  const outcome = await core.undo(actor, projectId)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.result as { nodeIds: string[] }
}
export async function redo(core: Core, projectId: string | null, actor = USER) {
  const outcome = await core.redo(actor, projectId)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.result as { nodeIds: string[] }
}

/** Undoes step by step until this one comes next. */
export async function undoUntil(core: Core, projectId: string | null, step: number | undefined): Promise<void> {
  while (stepsOf((await core.snapshot()).steps, projectId).undo?.id !== step) await undo(core, projectId)
}

/** Does an Action and gives the id of its entry in the Activity. */
export async function entryOf(core: Core, action: string, input: unknown, actor: Actor = AGENT): Promise<number> {
  const outcome = await core.run(actor, action, input)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.entry!
}

/** What the user is shown before they undo a part. */
export async function look(core: Core, part: Part) {
  const answer = await core.partToUndo(USER, part)
  if (!answer.ok) throw new Error(answer.reason)
  return answer.part
}
/** The same in short: what would be undone, and why the rest would not. */
export async function planned(core: Core, part: Part) {
  const { undone, stays } = await look(core, part)
  return { undone: undone.map(({ summary }) => summary), stays: Object.fromEntries(stays.map(({ summary, why }) => [summary, why])) }
}
/** Looks and confirms. */
export async function undoPart(core: Core, part: Part) {
  const outcome = await core.undoPart(USER, part, (await look(core, part)).seen)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome
}

/** The Agent of the chat, at work for one message. Each conversation has other messages, and all with the same program have its name. */
export const chat = (message: string, program: ChatProgram = 'claude') => ({ kind: 'agent', name: nameInChat(program), message }) satisfies ActingAgent
/** Keeps messages of one conversation, which belongs to this Project. */
export async function said(core: Core, projectId: string, ids: string[], state: ChatMessage['state'] = 'done'): Promise<void> {
  for (const id of ids) {
    const reason = await core.conversations.keep({ id: 'talk', projectId, program: 'claude', session: null }, {
      id, text: 'Words', nodes: [], sentAt: NOON, answer: [], state, problem: null, until: null, notes: [], startsAnew: false,
    })
    if (reason) throw new Error(reason)
  }
}
/** The messages of that conversation from which something can be undone. */
export const offered = async (core: Core) => (await core.conversations.undoable('talk')).toSorted()
/** The newest entries of a Project, or with `null` of the Model groups, as "state: summary". */
export const newest = async (core: Core, projectId: string | null, count = 50) =>
  (await core.activityOf(projectId, count)).map(({ state, summary }) => `${state}: ${summary}`)

/** Changes the data while no core has it open, for what an older version left or damage. */
export async function inDatabase(folder: string, sql: string): Promise<void> {
  const database = await PGlite.create(join(folder, 'database'))
  await database.exec(sql)
  await database.close()
}

/** A Project where every Action has something to change. */
export async function fullProject(core: Core) {
  const film = await newProject(core)
  const text = await film.add('text', 'Style', 'rain')
  const anna = await film.add('image', 'Anna', 'red coat', 'gpt_image_2_5')
  const max = await film.add('image', 'Max', 'beard', 'gpt_image_2_5')
  const scene = await film.add('video', 'Scene', 'slow push', 'kling3_0')
  const portrait = await film.picture(anna, 'portrait.png')
  const second = await film.picture(max, 'second.png')
  await film.act('link', { from: text, to: anna })
  await film.act('link', { from: anna, to: scene, port: 'start_image' })
  await film.act('put_in_port', { nodeId: scene, resultId: portrait, port: 'end_image' })
  await film.act('change_setting', { id: scene, name: 'duration', value: 5 })
  return { film, text, anna, max, scene, portrait, second, link: (await film.board()).links[1]!.id }
}
