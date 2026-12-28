import { listActions } from '../core'
import { actionTools } from './actions'
import { waitForApproval } from './approvals'
import { readBoard, readNode } from './board'
import { listProjects } from './projects'
import type { Tool } from './tool'

/** Every tool an Agent has. The list is the same as long as the app runs, because Codex does not ask for it again. */
export const TOOLS: Tool[] = [listProjects, readBoard, readNode, ...actionTools(listActions()), waitForApproval]
