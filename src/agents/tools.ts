import { listActions, type ActionDescription } from '../core'
import { actionTools } from './actions'
import { readActivity } from './activity'
import { waitForApproval } from './approvals'
import { readBoard, readNode } from './board'
import { lookAtResult } from './looks'
import { readModel, readModelGroups, searchModels } from './models'
import { listProjects } from './projects'
import { readPrice, readResultPrice, waitForRun } from './runs'
import type { Tool } from './tool'
import { searchVoices } from './voices'

const toolsFor = (actions: ActionDescription[]): Tool[] => [
  listProjects, readBoard, readNode, searchModels, readModel, readModelGroups, searchVoices, readPrice, readResultPrice, waitForRun, readActivity,
  lookAtResult,
  ...actionTools(actions), waitForApproval,
]

/** Every tool an Agent has. The list is the same as long as the app runs, because Codex does not ask for it again. */
export const TOOLS: Tool[] = toolsFor(listActions())
/** Those of the Agent in the chat, which cannot reach files on this Mac. The core refuses it the others as well. */
export const TOOLS_IN_CHAT: Tool[] = toolsFor(listActions().filter(({ usesFiles }) => !usesFiles))
