import { z } from 'zod'
import { Refusal } from '../refusal'
import type { Action } from './action'
import { changeModelGroup, createModelGroup, deleteModelGroup } from './modelGroups'

/** Every Action there is. The interface, shortcuts and Agents use these and nothing else. */
const ACTIONS = [createModelGroup, changeModelGroup, deleteModelGroup]

type Listed = (typeof ACTIONS)[number]
/** What each Action accepts, by its name. */
export type ActionInputs = { [Each in Listed as Each['name']]: z.input<Each['input']> }

const BY_NAME = new Map<string, Action>(ACTIONS.map((action) => [action.name, action]))

export function findAction(name: string): Action {
  const action = BY_NAME.get(name)
  if (!action) throw new Refusal(`There is no Action called "${name}".`)
  return action
}

export interface ActionDescription {
  name: string
  description: string
  /** JSON Schema. */
  input: Record<string, unknown>
}

export const listActions = (): ActionDescription[] =>
  ACTIONS.map(({ name, description, input }) => ({ name, description, input: z.toJSONSchema(input, { io: 'input' }) }))
