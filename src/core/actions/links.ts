import { z } from 'zod'
import { canLink, defaultPort, type Port } from '../../shared/ports'
import type { Link } from '../../shared/types'
import { Refusal } from '../refusal'
import { defineAction } from './action'
import { countOf, emptyPort, existing, idFor, KIND_NAMES, nameOf, newId, nodeOnBoard, portsOf, type NodeOnBoard } from './board'

/** Why `canLink` said no. */
function whyNot(from: NodeOnBoard, to: NodeOnBoard, port: Port, links: Link[]): string {
  if (from.id === to.id) return 'A Node cannot be linked to itself.'
  if (port.kind !== from.kind) return `"${port.label}" takes ${KIND_NAMES[port.kind]}, and "${nameOf(from)}" gives ${KIND_NAMES[from.kind]}.`
  if (links.some((link) => link.from === from.id && link.to === to.id && link.port === port.id)) {
    return `"${nameOf(from)}" is already linked to "${port.label}" of "${nameOf(to)}".`
  }
  return `"${nameOf(from)}" already gets something from "${nameOf(to)}", so this Link would make a loop.`
}

export const link = defineAction({
  name: 'link',
  description: 'Links a Node to a Port of another, which then gets its text or Assets. In a Port that takes one file, the Link replaces what was there. Returns its id.',
  input: z.strictObject({
    id: newId,
    from: z.string().describe('The id of the Node that gives.'),
    to: z.string().describe('The id of the Node that gets.'),
    port: z.string().optional().describe('The name of the Port, such as "start_image". Left out, the first that fits is used, references before frames.'),
  }),
  async run({ input, rows, models }) {
    const { node: to, board } = await nodeOnBoard(rows, input.to)
    const from = board.nodes.find((node) => node.id === input.from)
    if (!from) {
      await existing(rows, 'nodes', input.from)
      throw new Refusal('Only Nodes of the same Project can be linked.')
    }
    const { ports, owner } = await portsOf(models, to, board)
    const port = input.port === undefined ? defaultPort(ports, from.kind) : ports.find((each) => each.id === input.port)
    if (!port || port.unsupported) {
      throw new Refusal(input.port === undefined
        ? `${owner} takes no ${KIND_NAMES[from.kind]} input.`
        : `${owner} has no "${port?.label ?? input.port}" input.`)
    }
    if (!canLink(from, to, port, board.links)) throw new Refusal(whyNot(from, to, port, board.links))
    if (!port.many) await emptyPort(rows, to, port.id)
    const id = await idFor(rows, 'links', input.id)
    await rows.insert('links', {
      id, projectId: to.projectId, from: from.id, to: to.id, port: port.id, position: await rows.nextPosition(),
    })
    return { summary: `link ${nameOf(from)} to ${nameOf(to)}`, result: { id } }
  },
})

export const unlink = defineAction({
  name: 'unlink',
  description: 'Removes Links.',
  input: z.strictObject({ ids: z.array(z.string()).min(1, 'Say which Links.').describe('The ids of the Links.') }),
  async run({ input, rows }) {
    const ids = new Set(input.ids)
    let summary = `remove ${countOf(ids.size, 'Link')}`
    for (const id of ids) {
      const { from, to } = await existing(rows, 'links', id)
      if (ids.size === 1) {
        summary = `unlink ${nameOf(await existing(rows, 'nodes', from))} from ${nameOf(await existing(rows, 'nodes', to))}`
      }
      await rows.remove('links', id)
    }
    return { summary }
  },
})
