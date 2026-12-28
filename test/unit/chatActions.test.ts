import { expect, it } from 'vitest'
import { TOOLS_IN_CHAT } from '../../src/agents/tools'
import { idsIn, nodesOf, outcomeOf, wordsOf } from '../../src/shared/chatActions'

it('has short words for every tool of the Agent in the chat', () => {
  for (const { name } of TOOLS_IN_CHAT) expect(wordsOf({ name })).toMatch(/^[A-Z][a-z0-9 ]{3,30}$/)
  expect(wordsOf({ name: 'rename_node' }, ['Anna'])).toBe('Rename node: Anna')
  expect(wordsOf({ name: 'read_board' })).toBe('Look at the board')
  expect(wordsOf({ name: 'move_nodes' }, ['Anna', 'Max', 'Rain', 'Tram', 'Sea'])).toBe('Move nodes: Anna, Max, Rain and 2 more')
  // Once it is done, in the words of undo.
  expect(wordsOf({ name: 'do_together', did: 'add Anna and 5 more changes' }, ['Anna'])).toBe('Add Anna and 5 more changes')
})

it('finds the things an Action names, and nothing in its texts', () => {
  expect(idsIn({ id: 'anna', text: 'max', name: 'rain' })).toEqual(['anna'])
  expect(idsIn({ actions: [
    { action: 'add_node', input: { id: 'anna', kind: 'image', x: 1 } }, { action: 'link', input: { from: 'rain', to: 'anna', port: 'start_image' } },
    { action: 'move_nodes', input: { nodes: [{ id: 'max', x: 1, y: 2 }] } }, { action: 'delete_nodes', input: { ids: ['tram', 'sea'] } },
    { action: 'put_in_port', input: { nodeId: 'max', resultId: 'fox' } },
  ] })).toEqual(['anna', 'rain', 'max', 'tram', 'sea', 'fox'])
  for (const nothing of [null, 'anna', 7, []]) expect(idsIn(nothing)).toEqual([])
  expect(idsIn({ ids: Array.from({ length: 5000 }, (_, index) => `node-${index}`) })).toHaveLength(100)
})

it('leads from the things an Action names to their Nodes', () => {
  const [anna, max, rain] = ['anna', 'max', 'rain'].map((id) => ({ id })) as [{ id: string }, { id: string }, { id: string }]
  const rows = {
    nodes: [anna, max, rain], links: [{ id: 'link-1', from: 'rain', to: 'anna' }],
    results: [{ id: 'fox', nodeId: 'max' }, { id: 'loose', nodeId: '' }, { id: 'orphan', nodeId: 'deleted' }], runs: [{ id: 'run-1', nodeId: 'anna' }],
  }
  expect(nodesOf(['max'], rows)).toEqual([max])
  expect(nodesOf(['link-1', 'anna', 'fox'], rows)).toEqual([rain, anna, max])
  expect(nodesOf(['run-1', 'film', 'loose', 'orphan', 'deleted'], rows)).toEqual([anna])
})

it('tells what became of an Action from the answer of our tool', () => {
  const became = (tool: string, answer: unknown, failed = false) => outcomeOf(tool, JSON.stringify(answer), failed)
  expect(became('add_node', { done: true, result: { id: 'anna' }, step: { id: 7, summary: 'add Anna' } })).toEqual({ state: 'done', did: 'add Anna', made: ['anna'] })
  expect(became('undo', { done: true, changedNodes: ['anna', 'max'] })).toEqual({ state: 'done', made: ['anna', 'max'] })
  expect(became('generate', { done: false, approval: { id: 'approval-1', runs: [{ node: { id: 'anna' } }] }, next: 'Wait.' })).toEqual({ state: 'asked' })
  expect(became('wait_for_approval', { id: 'approval-1', state: 'done', results: [{ id: 'run-1' }] })).toEqual({ state: 'done', did: 'you approved it', made: ['run-1'] })
  expect(became('wait_for_approval', { id: 'approval-1', state: 'declined', why: 'Too dark' })).toEqual({ state: 'done', did: 'you declined it' })
  expect(became('wait_for_approval', { id: 'approval-1', state: 'waiting' })).toEqual({ state: 'done' })
  // Nobody was asked about these.
  expect(became('generate', { done: true, result: { id: 'run-1' }, withinBudget: true, budgetLeft: 3 })).toEqual({ state: 'done', made: ['run-1'], withinBudget: true })
  expect(became('wait_for_approval', { id: 'approval-1', state: 'done', results: [{ id: 'run-1' }], withinBudget: true }))
    .toEqual({ state: 'done', did: 'the budget allowed it meanwhile', made: ['run-1'] })
  // What it only read made nothing.
  expect(became('read_board', { project: { id: 'film' }, nodes: [{ id: 'anna' }] })).toEqual({ state: 'done' })
  expect(became('rename_node', 'This Node no longer exists.', true)).toEqual({ state: 'failed' })
  for (const text of [null, '', 'Renamed.', '{"done":true,', 'null', '[]']) expect(outcomeOf('rename_node', text, false)).toEqual({ state: 'done' })
})
