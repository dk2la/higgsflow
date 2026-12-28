import { listActions } from '../core'
import { actionTools } from './actions'
import { readActivity } from './activity'
import { waitForApproval } from './approvals'
import { readBoard, readNode } from './board'
import { readModel, readModelGroups, searchModels } from './models'
import { lookAtResult } from './pictures'
import { listProjects } from './projects'
import { readPrice, waitForRun } from './runs'
import type { Tool } from './tool'
import { searchVoices } from './voices'

/** Every tool an Agent has. The list is the same as long as the app runs, because Codex does not ask for it again. */
export const TOOLS: Tool[] = [
  listProjects, readBoard, readNode, searchModels, readModel, readModelGroups, searchVoices, readPrice, waitForRun, readActivity,
  lookAtResult,
  ...actionTools(listActions()), waitForApproval,
]
