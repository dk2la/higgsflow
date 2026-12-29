import { expect, it } from 'vitest'
import { around, type BoardWithRuns } from '../../src/shared/around'
import { fullText, isOutdated, linkedAssets, misfits, passedDown, plannedMode, practiceInPorts, problems, runParams } from '../../src/shared/board'
import type { JobState, Rows } from '../../src/shared/changes'
import { inputPorts, mediaPorts } from '../../src/shared/ports'
import { actionsOnResults, generatingSince, heldUp, jobsGoingOn, lackingOf, newestRun, notMade, unfinished, unfinishedActions, unsettled } from '../../src/shared/runs'
import { SAMPLE_MODELS } from '../../src/shared/sampleModels'
import type { MediaKind } from '../../src/shared/types'

/** The same numbers for the same seed, so that a Board that fails can be looked at again. */
function chances(seed: number) {
  const next = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  return { below: (count: number) => Math.floor(next() * count), oneOf: <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!, is: (chance: number) => next() < chance }
}

/** A Board on which everything can happen that a card shows: texts that are passed on, upscaled Results, Runs that failed, Nodes that are gone. */
function anyBoard(seed: number): BoardWithRuns {
  const { below, oneOf, is } = chances(seed)
  const nodes: BoardWithRuns['nodes'] = Array.from({ length: 12 }, (_, index) => {
    const model = is(0.35) ? null : oneOf(SAMPLE_MODELS)
    return {
      id: `node ${index}`, projectId: 'film', kind: model?.kind ?? 'text', name: `Node ${index}`, text: is(0.7) ? `text ${index}` : '', modelId: model?.id ?? null, settings: {},
      voice: null, variants: 1 + below(4), x: 0, y: 0, position: index,
    }
  })
  const base = { projectId: 'film' }
  const runs: Rows['runs'][] = []
  const jobs: Rows['jobs'][] = []
  const results: Rows['results'][] = []
  for (let index = 0; index < 30; index++) {
    const node = oneOf(nodes)
    if (node.kind === 'text') continue
    // One from a Project file can have come from the Result of another Node.
    const original = is(0.3) && results.length ? (is(0.3) ? oneOf(results) : results.findLast((result) => result.nodeId === node.id)) : undefined
    const model = SAMPLE_MODELS.find(({ id }) => id === node.modelId)!
    const run: Rows['runs'] = {
      ...base, id: `run ${index}`, nodeId: is(0.1) ? 'gone' : node.id, state: oneOf(['running', 'done', 'failed', 'interrupted']), kind: node.kind, name: node.name, prompt: '',
      modelId: model.id, modelName: model.name, settings: {}, credits: 2, madeFrom: JSON.stringify([model.id, is(0.5) ? {} : { prompt: node.text }]), count: 1 + below(3),
      startedAt: index, practice: false, budgetId: null, resultId: original?.id ?? null, action: original ? 'upscale_result' : 'generate', position: index,
    }
    runs.push(run)
    const isFromBeforeJobs = is(0.2)
    for (let place = 0; place < run.count; place++) {
      const job: Rows['jobs'] = {
        ...base, id: `${run.id} job ${place}`, runId: run.id, state: oneOf<JobState>(['waiting', 'sending', 'accepted', 'arrived', 'arrived', 'failed', 'unclear']),
        sentAt: is(0.8) ? index : null, higgsfieldId: null, reason: is(0.4) ? oneOf(['No connection.', 'Refused']) : null, position: place,
      }
      if (!isFromBeforeJobs) jobs.push(job)
      if (job.state !== 'arrived') continue
      results.push({
        ...base, id: `${run.id} result ${place}`, nodeId: is(0.1) ? 'gone' : run.nodeId, runId: run.id, jobId: job.id, kind: node.kind as MediaKind, status: oneOf(['new', 'kept', 'kept', 'trashed']),
        origin: is(0.9) ? 'generated' : 'file', name: `Result ${results.length}`, file: null, parts: [], seed: 1, prompt: '', modelId: model.id, modelName: model.name, settings: null,
        credits: 2, madeFrom: run.madeFrom, cameFrom: original ? { resultId: original.id, action: 'upscale_result' } : null, createdAt: index, practice: is(0.1), position: results.length,
      })
    }
  }
  const links: BoardWithRuns['links'] = []
  for (const [index, node] of nodes.entries()) {
    const model = SAMPLE_MODELS.find(({ id }) => id === node.modelId)
    // Only from earlier ones, so that there are no loops.
    for (const from of nodes.slice(0, index)) {
      const port = inputPorts(node, model, []).find(({ kind }) => kind === from.kind)
      if (port && is(0.3)) links.push({ ...base, id: `${from.id} to ${node.id}`, from: from.id, to: node.id, port: is(0.1) ? 'image_references' : port.id, position: below(100) })
    }
    const own = model && mediaPorts(model).find(({ kind }) => results.some((result) => result.kind === kind))
    if (own && is(0.4)) node.attached = { [own.id]: results.filter(({ kind }) => kind === own.kind && is(0.2)).map(({ id }) => id) }
  }
  return { nodes, links: links.sort((a, b) => a.position - b.position), results, runs, jobs }
}

/** Everything the card of a Node works out from its Board. */
function shownOn(board: BoardWithRuns, id: string) {
  const { runs, jobs, results } = board
  const node = board.nodes.find((each) => each.id === id)!
  const model = SAMPLE_MODELS.find((each) => each.id === node.modelId)
  const ofNode = runs.filter((run) => run.nodeId === id)
  const newest = newestRun(runs, id)
  const own = results.filter((result) => result.nodeId === id)
  return {
    ports: inputPorts(node, model, board.links), text: fullText(board, node), passed: passedDown(board, node), own,
    ...(model && {
      assets: linkedAssets(board, node, model), params: runParams(board, node, model), mode: plannedMode(board, node, model), misfits: misfits(board, node, model),
      problems: problems(board, node, model), practice: practiceInPorts(board, node, model), outdated: isOutdated(board, node, model),
    }),
    since: generatingSince(runs, id), waiting: jobsGoingOn(runs, jobs, id), unfinished: unfinished(runs, jobs, results, id), held: heldUp(ofNode, jobs),
    works: actionsOnResults(ofNode, jobs, () => true), ended: unfinishedActions(ofNode, jobs, results), unclear: unsettled(ofNode, jobs),
    missing: newest && notMade(newest, jobs, results), lacking: own.map((result) => lackingOf(result, jobs)),
  }
}

it('gives a Node a part of the Board with which everything on its card is the same', () => {
  let [left, all] = [0, 0]
  for (let seed = 1; seed <= 150; seed++) {
    const board = anyBoard(seed)
    for (const { id } of board.nodes) {
      const part = around(board, id)
      expect(shownOn(part, id), `Board ${seed}, ${id}`).toEqual(shownOn(board, id))
      left += part.results.length
      all += board.results.length
    }
  }
  expect(left, 'much is left out').toBeLessThan(all / 2)
})

it('is nothing for a Node that is gone', () => {
  expect(around(anyBoard(1), 'another')).toEqual({ nodes: [], links: [], results: [], runs: [], jobs: [] })
})
