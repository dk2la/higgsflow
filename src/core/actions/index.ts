import { z } from 'zod'
import { Refusal } from '../refusal'
import type { Action } from './action'
import { fetchAgain } from './fetchAgain'
import { saveFrame } from './frames'
import { generate } from './generate'
import { link, unlink } from './links'
import { changeModelGroup, createModelGroup, deleteModelGroup } from './modelGroups'
import {
  addNode, changeSetting, changeVariants, chooseModel, chooseVoice, deleteNodes, duplicateNode, moveNodes, renameNode, writeText,
} from './nodes'
import { putInPort, takeOutOfPort } from './ports'
import { exportProjectAction, importProject } from './projectFiles'
import { createProject, deleteProject, renameProject, setBudget } from './projects'
import { removeBackground, upscaleResult } from './resultRuns'
import { addFile, keepResult, putResultOnBoard, restoreResult, trashResult } from './results'
import { answerUnclearJob } from './unclearJobs'
import { saveView } from './views'

/** Every Action there is. The interface, shortcuts and Agents use these and nothing else. */
const ACTIONS = [
  createProject, renameProject, setBudget, deleteProject, exportProjectAction, importProject,
  addNode, moveNodes, renameNode, duplicateNode, deleteNodes, writeText, chooseModel, changeSetting, chooseVoice, changeVariants,
  link, unlink, putInPort, takeOutOfPort,
  addFile, keepResult, trashResult, restoreResult, putResultOnBoard, saveFrame, saveView, generate, upscaleResult, removeBackground,
  answerUnclearJob, fetchAgain,
  createModelGroup, changeModelGroup, deleteModelGroup,
]

type Listed = (typeof ACTIONS)[number]
export type ActionName = Listed['name']
/** One of them, whichever it is. */
export type KnownAction = Action & { name: ActionName }
/** What each Action accepts, by its name. */
export type ActionInputs = { [Each in Listed as Each['name']]: z.input<Each['input']> }

/** Actions to do, in the types of what each accepts. */
export type AskedAction = { [Name in keyof ActionInputs]: { action: Name; input: ActionInputs[Name] } }[keyof ActionInputs]

const BY_NAME = new Map<string, KnownAction>(ACTIONS.map((action) => [action.name, action]))

export function findAction(name: string): KnownAction {
  const action = BY_NAME.get(name)
  if (!action) throw new Refusal(`There is no Action called "${name}".`)
  return action
}

export interface ActionDescription {
  name: string
  description: string
  /** Whether undo can take it back. */
  undoable: boolean
  /** Whether it is refused together with others. */
  alone: boolean
  /** Whether Agents are refused, and get no tool for it. */
  userOnly: boolean
  /** Whether it names a file on this Mac, so that the Agent in the chat is refused and gets no tool for it. */
  usesFiles: boolean
  /** What an Agent cannot do by itself. */
  needsApproval: Action['needsApproval']
  /** JSON Schema. */
  input: Record<string, unknown>
}

export const listActions = (): ActionDescription[] =>
  ACTIONS.map(({ name, description, undoable, alone, userOnly, usesFiles, needsApproval, input }: Action) => ({
    name, description, undoable: undoable === undefined, alone: alone === true, userOnly: userOnly === true, usesFiles: usesFiles === true, needsApproval,
    input: z.toJSONSchema(input, { io: 'input' }),
  }))
