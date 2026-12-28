import { runParams } from '../../../shared/board'
import { creditsFor } from '../../../shared/credits'
import { fakeCredits } from '../../../shared/fake'
import { missingResults } from '../../../shared/runs'
import type { BoardNode, Model } from '../../../shared/types'
import { currentProject, findModel, type OpenProject } from '../copy'
import { act } from './act'

/** How many Results a Node is still waiting for. `null` when it is not generating. */
export function waitingFor(project: OpenProject, nodeId: string): number | null {
  const run = project.runs.find((each) => each.nodeId === nodeId && each.state === 'running')
  return run ? missingResults(run, project.results) : null
}

/** The Credits on the button, for all variants. Worked out here only as long as they are made up; real ones are the core's to ask for. */
export const shownCredits = (node: BoardNode, model: Model, params: Record<string, unknown>): number =>
  creditsFor(fakeCredits(model.kind, params), node.variants)

/** Nodes for which Generate was pressed and the core has not answered. */
const asking = new Set<string>()

/** Pressing it again meanwhile does nothing. */
export async function generate(id: string): Promise<void> {
  const project = currentProject()
  if (asking.has(id) || waitingFor(project, id) !== null) return
  asking.add(id)
  const node = project.nodes.find((each) => each.id === id)
  const model = findModel(node?.modelId ?? null)
  // Where no button shows a price, nobody agreed to one.
  await act('generate', { id, credits: node && model ? shownCredits(node, model, runParams(project, node, model)) : 0 }, id)
  asking.delete(id)
}
