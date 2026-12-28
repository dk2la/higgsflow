import { expect, it } from 'vitest'
import { fullText, LONGEST_TEXT, passedDown, tooLong } from '../../src/shared/board'
import { boardOf, type BoardTables } from '../../src/shared/boardOf'
import { inputPorts, isLinkedParam, takesMany } from '../../src/shared/ports'
import { SAMPLE_MODELS } from '../../src/shared/sampleModels'
import type { Board, BoardNode } from '../../src/shared/types'

const text = (id: string, own = ''): BoardNode => ({ id, kind: 'text', name: id, text: own, modelId: null, settings: {}, voice: null, variants: 1, x: 0, y: 0 })

/** Each layer has two Nodes, both linked to both of the next, so each layer doubles the text. */
function layers(count: number, own: string): Board {
  const nodes: BoardNode[] = []
  const links: Board['links'] = []
  for (let layer = 0; layer < count; layer++) {
    for (const side of ['a', 'b']) {
      nodes.push(text(`${side}${layer}`, layer ? '' : own))
      if (layer) for (const from of ['a', 'b']) links.push({ id: `${from}${side}${layer}`, from: `${from}${layer - 1}`, to: `${side}${layer}`, port: 'text' })
    }
  }
  return { nodes, links, results: [] }
}

it('passes texts down in the order of the Links, also where ways part and meet again', () => {
  const board = layers(3, 'x')
  board.nodes[1]!.text = 'y'
  expect(fullText(board, board.nodes[4]!)).toBe('x\n\ny\n\nx\n\ny')
  expect(passedDown(board, board.nodes[4]!).map(({ from, text }) => [from.id, text])).toEqual([['a1', 'x\n\ny'], ['b1', 'x\n\ny']])
})

it('follows neither every way through many layers of Links nor a long row of them one inside the other', () => {
  const board = layers(200, '')
  expect(fullText(board, board.nodes.at(-1)!)).toBe('')
  const nodes = Array.from({ length: 20_000 }, (_, index) => text(`n${index}`, index ? '' : 'first'))
  const row: Board = { nodes, links: nodes.slice(1).map(({ id }, index) => ({ id, from: `n${index}`, to: id, port: 'text' })), results: [] }
  expect(fullText(row, nodes.at(-1)!)).toBe('first')
})

it('finds a text that is too long without making it, counting as the full text does', () => {
  expect(tooLong(layers(5000, 'x'))).toBeDefined()
  const exact = layers(2, 'x'.repeat(LONGEST_TEXT / 2 - 1))
  expect(fullText(exact, exact.nodes[2]!)).toHaveLength(LONGEST_TEXT)
  expect(tooLong(exact)).toBeUndefined()
  const more = { ...exact, nodes: exact.nodes.with(1, text('b0', `${exact.nodes[1]!.text}x`)) }
  expect(tooLong(more)?.id).toBe('a1')
  // Making it shorter is no reason to refuse, although it still is too long.
  const most = { ...exact, nodes: exact.nodes.with(1, text('b0', `${exact.nodes[1]!.text}xx`)) }
  expect(tooLong(more, most)).toBeUndefined()
  expect(tooLong(most, more)?.id).toBe('a1')
})

it.each(['constructor', 'toString', 'valueOf', '__proto__'])('takes "%s" for a Port like any other nobody has', (port) => {
  const row = { id: 'x', projectId: 'film', position: 0 }
  const tables: BoardTables = {
    nodes: [{ ...text('scene'), kind: 'video', projectId: 'film', position: 0 }], links: [], results: [],
    attachedAssets: [{ ...row, nodeId: 'scene', port, resultId: 'clip' }],
  }
  const [scene] = boardOf(tables, 'film').nodes
  expect(Object.entries(scene!.attached!)).toEqual([[port, ['clip']]])
  expect([isLinkedParam(port), takesMany(port)]).toEqual([false, true])
  const ports = inputPorts(scene!, SAMPLE_MODELS.find(({ id }) => id === 'kling3_0'), [])
  expect(ports.at(-1)).toMatchObject({ id: port, label: port, unsupported: true })
})
