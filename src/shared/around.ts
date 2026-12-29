import type { BoardOfRows } from './boardOf'
import type { Rows } from './changes'
import { onceFor } from './onceFor'

/** A Board with the Runs on it and their Jobs. */
export interface BoardWithRuns extends BoardOfRows {
  runs: Rows['runs'][]
  jobs: Rows['jobs'][]
}

const sorted = onceFor(({ nodes, links, results, runs, jobs }: BoardWithRuns) => ({
  nodes: new Map(nodes.map((node) => [node.id, node])),
  linksTo: Map.groupBy(links, ({ to }) => to),
  results: new Map(results.map((result) => [result.id, result])),
  resultsOfNode: Map.groupBy(results, ({ nodeId }) => nodeId),
  resultsOfRun: Map.groupBy(results, ({ runId }) => runId),
  places: new Map(results.map((result, index) => [result, index])),
  runs: Map.groupBy(runs, ({ nodeId }) => nodeId),
  jobs: Map.groupBy(jobs, ({ runId }) => runId),
}))

/**
 * The part of a Board that a Node depends on: what reaches it, its Results with what they were made of, and its Runs. What is worked out
 * for the Node comes out the same as with the whole Board, and does not have to be worked out again when something else changes.
 */
export function around(board: BoardWithRuns, id: string): BoardWithRuns {
  const all = sorted(board)
  const nodes = new Map<string, BoardWithRuns['nodes'][number]>()
  const links: BoardWithRuns['links'] = []
  const left = [id]
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    const node = all.nodes.get(next)
    if (!node || nodes.has(next)) continue
    nodes.set(next, node)
    // Only texts are passed on through a Node.
    if (next !== id && node.kind !== 'text') continue
    const into = all.linksTo.get(next) ?? []
    links.push(...into)
    left.push(...into.map(({ from }) => from))
  }
  const runs = all.runs.get(id) ?? []
  const attached = Object.values(nodes.get(id)?.attached ?? {}).flat()
  const results = new Set([
    ...[...nodes.keys()].flatMap((each) => all.resultsOfNode.get(each) ?? []),
    ...[...attached, ...runs.map(({ resultId }) => resultId)].flatMap((each) => all.results.get(each ?? '') ?? []),
    ...runs.flatMap((run) => all.resultsOfRun.get(run.id) ?? []),
  ])
  // A set goes on to what is added on the way.
  for (const { cameFrom } of results) {
    const original = cameFrom && all.results.get(cameFrom.resultId)
    if (original) results.add(original)
  }
  return {
    nodes: [...nodes.values()], links, runs, jobs: runs.flatMap((run) => all.jobs.get(run.id) ?? []),
    // Which one is the newest matters.
    results: [...results].sort((one, other) => all.places.get(one)! - all.places.get(other)!),
  }
}
