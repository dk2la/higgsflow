import { isDeepStrictEqual } from 'node:util'
import { projectName } from '../shared/names'
import { nameOf } from './actions/board'
import { isInActivity, nodesOf } from './activity'
import { differing, valueIn, valuesOf } from './builtOn'
import type { RowChange, RowStore } from './rows'

/** What was there in place of what Actions write or delete, by where it was, and what the user calls the thing it belongs to. */
export type Overwritten = ReadonlyMap<string, { value: unknown; name: string | null }>

/** Where something is on the Board says nothing about whether it may be deleted. */
const PLACE = new Set(['x', 'y', 'position'])

/** What these changes, which are not saved yet, put something else in place of. What is only added takes nothing away. */
export async function overwrittenBy(rows: RowStore, changes: RowChange[]): Promise<Overwritten> {
  const names = new Map(changes.flatMap(({ table, id, before }) => (table === 'nodes' && before ? [[id, nameOf(before)]] : [])))
  async function nameFor(change: RowChange): Promise<string | null> {
    if (change.table === 'projects') return projectName(change.before!.name)
    const [nodeId = change.id] = change.table === 'nodes' ? [change.id] : nodesOf([change])
    const node = names.has(nodeId) ? null : await rows.get('nodes', nodeId)
    return names.get(nodeId) ?? (node && nameOf(node))
  }
  const all = new Map<string, { value: unknown; name: string | null }>()
  for (const change of changes) {
    if (!change.before || !isInActivity(change)) continue
    const { table, id, before, after } = change
    const values = after ? differing(table, before, after) : valuesOf(table, before).filter((value) => !PLACE.has(value))
    const name = await nameFor(change)
    for (const value of values) all.set(`${table} ${id} ${value}`, { value: valueIn(table, before, value), name })
  }
  return all
}

/** A sentence about what would be overwritten now and was not there `then`, or is another one. `null` if there is no such thing. */
export function lostSince(now: Overwritten, then: Overwritten): string | null {
  const lost = [...now].filter(([at, { value }]) => !then.has(at) || !isDeepStrictEqual(then.get(at)!.value, value))
  if (!lost.length) return null
  const names = [...new Set(lost.flatMap(([, { name }]) => (name === null ? [] : [`"${name}"`])))]
  const what = names.length ? new Intl.ListFormat('en-GB').format(names) : 'Something'
  return `${what} ${names.length > 1 ? 'were' : 'was'} changed since you were asked, and that would be lost.`
}
