import { isDeepStrictEqual } from 'node:util'
import { tooLong } from '../shared/board'
import type { Actor, Rows } from '../shared/changes'
import { portLabel, reaches, takesMany } from '../shared/ports'
import { nameOf } from './actions/board'
import { isInActivity, isLeftByUndo, undidPart, type ActivityEntry, type Wrote } from './activity'
import { fieldOf, namedIn, type Recorded } from './fields'

/**
 * Works out what of the Activity can be undone although other things were done since, and what stays because something was built on
 * it. It goes by the rows alone and knows nothing of single Actions: an entry can be undone if nothing that remains wrote the same
 * values again or names a row that would go, and the Board still follows its rules without it.
 */

/** A row where it belongs. */
export type Held = { [T in Recorded]: { table: T; id: string; row: Rows[T] } }[Recorded]
type Place = Pick<Held, 'table' | 'id'>

const keyOf = ({ table, id }: Place) => `${table} ${id}`
const wroteIn = ({ changes }: ActivityEntry) => changes.filter(isInActivity)

/** The rows of a Project, or the Model groups, to try changes on. */
class Rehearsal {
  readonly #rows = new Map<Recorded, Map<string, Held>>()
  /** The rows that name a row. */
  readonly #naming = new Map<string, Map<string, Place>>()

  constructor(rows: Held[]) {
    for (const each of rows) this.set(each, each.row)
  }

  get<T extends Recorded>(table: T, id: string): Rows[T] | null {
    return (this.#rows.get(table)?.get(id)?.row as Rows[T] | undefined) ?? null
  }

  all<T extends Recorded>(table: T): Rows[T][] {
    return [...(this.#rows.get(table)?.values() ?? [])].map(({ row }) => row as Rows[T])
  }

  set({ table, id }: Place, row: Held['row'] | null): void {
    const rows = this.#rows.get(table) ?? new Map<string, Held>()
    this.#rows.set(table, rows)
    const [place, key, before] = [{ table, id }, keyOf({ table, id }), rows.get(id)]
    if (before) for (const named of namedIn(table, before.row)) this.#naming.get(keyOf(named))?.delete(key)
    if (!row) return void rows.delete(id)
    rows.set(id, { table, id, row } as Held)
    for (const named of namedIn(table, row)) {
      const naming = this.#naming.get(keyOf(named)) ?? new Map<string, Place>()
      this.#naming.set(keyOf(named), naming.set(key, place))
    }
  }

  /** The rows that name this one. */
  naming(place: Place): Held[] {
    return [...(this.#naming.get(keyOf(place))?.values() ?? [])].map(({ table, id }) => this.#rows.get(table)!.get(id)!)
  }

  texts = () => ({ nodes: this.all('nodes'), links: this.all('links') })
}

/**
 * The names of the values that differ. A value is a field, or each setting in one: "settings duration". A field that did not exist
 * yet when one of the rows was written says nothing.
 */
export function differing(table: Recorded, before: Held['row'], after: Held['row']): string[] {
  const [a, b] = [before, after] as unknown as Record<string, unknown>[]
  return Object.keys(a!).flatMap((field) => {
    const [old, now] = [a![field], b![field]]
    if (old === now || !(field in b!) || isDeepStrictEqual(old, now)) return []
    if (!fieldOf(table, field)?.byName) return [field]
    const [some, others] = [old, now] as Record<string, unknown>[]
    return Object.keys({ ...some, ...others }).filter((name) => !isDeepStrictEqual(some![name], others![name])).map((name) => `${field} ${name}`)
  })
}
/** The names of all values of a row. */
export const valuesOf = (table: Recorded, row: Held['row']): string[] => Object.entries(row).flatMap(([field, value]) => (
  fieldOf(table, field)?.byName ? Object.keys(value as object).map((name) => `${field} ${name}`) : [field]
))
/** The field a value is in, and the name it has there. */
function placeOf(value: string): [field: string, name: string] {
  const [field] = value.split(' ', 1) as [string]
  return [field, value.slice(field.length + 1)]
}
export function valueIn(table: Recorded, row: Held['row'], value: string): unknown {
  const [field, name] = placeOf(value)
  const held = (row as unknown as Record<string, unknown>)[field]
  return fieldOf(table, field)?.byName ? (held as Record<string, unknown>)[name] : held
}

/** The row, but with these values as they are in the other one. */
function withValues<Row extends Held['row']>(table: Recorded, row: Row, values: string[], other: Held['row']): Row {
  const made = { ...row } as Record<string, unknown>
  for (const value of values) {
    const [field, name] = placeOf(value)
    const wanted = (other as unknown as Record<string, unknown>)[field]
    if (!fieldOf(table, field)?.byName) made[field] = wanted
    else {
      const { [name]: _, ...others } = made[field] as Record<string, unknown>
      made[field] = name in (wanted as object) ? { ...others, [name]: (wanted as Record<string, unknown>)[name] } : others
    }
  }
  return made as Row
}

/** Who did something to a row later that remains: the newest of each. */
interface Since {
  made?: Actor
  removed?: Actor
  /** By the value they wrote. */
  wrote: Map<string, Actor>
  /** The same for undoing a part, which only put back what was there. It explains why a value is another one, but built nothing. */
  putBack: Map<string, Actor>
}

export interface Known {
  /** All rows of the Project, or the Model groups, as they are now. */
  rows: Held[]
  /** All that holds now of what was done since the oldest of the `chosen` entries, which is the last one here. Newest first. */
  entries: ActivityEntry[]
  chosen: ReadonlySet<number>
  /** The names of the Ports a Model gives a Node, by its id. Missing if it was never described. */
  ports: ReadonlyMap<string, ReadonlySet<string>>
}

export interface Plan {
  undone: ActivityEntry[]
  stays: { entry: ActivityEntry; why: string[] }[]
  /** What there is to write, each row once. */
  writes: Wrote[]
}

/** More reasons than these help nobody. */
const MOST_REASONS = 3

/** Goes through the entries from the newest on, so that each is tried on what is left of those after it. */
export function planPart({ rows, entries, chosen, ports }: Known): Plan {
  const [now, board] = [new Rehearsal(rows), new Rehearsal(rows)]
  const { since, words, whoDid } = remembered(board, entries)
  const plan: Plan = { undone: [], stays: [], writes: [] }
  const written = new Map<string, Place>()

  /** Takes an entry back on the Board, or leaves the Board as it is and says why. */
  function takeBack(changes: Wrote[]): string[] {
    const rewritten = changes.flatMap((change) => whyRewritten(change))
    if (rewritten.length) {
      const own = new Set(changes.map(keyOf))
      const needed = changes.flatMap((change) => (!change.before && board.get(change.table, change.id) ? whyNeeded(change, own) : []))
      return [...needed, ...rewritten]
    }
    const before = canLengthen(changes) ? board.texts() : null
    const were = changes.map((change) => ({ place: change, row: board.get(change.table, change.id) }))
    for (const { table, id, before: old, after } of changes) {
      const there = board.get(table, id)
      board.set({ table, id }, old && there && after ? withValues(table, there, differing(table, old, after), old) : old)
    }
    const broken = changes.flatMap((change) => whyBroken(change))
    const long = before && !broken.length ? tooLong(board.texts(), before) : undefined
    if (long) broken.push(`The full text of "${nameOf(long)}", with what is passed down to it, would be too long.`)
    if (broken.length) for (const { place, row } of were) board.set(place, row)
    else for (const { place: { table, id } } of were) written.set(keyOf({ table, id }), { table, id })
    return broken
  }

  /** Why a row cannot be as it was before the change: it is not as the change left it any more. */
  function whyRewritten({ table, id, before, after }: Wrote): string[] {
    const there = board.get(table, id)
    if (!after) return there ? [whoDid({ table, id }, 'made')] : []
    if (!there) return [whoDid({ table, id }, 'removed')]
    const mine = new Set(before ? differing(table, before, after) : valuesOf(table, there))
    const { wrote, putBack } = since({ table, id })
    const why = new Set<string>()
    const explain = (value: string, by: Actor | undefined) => {
      const { it } = words({ table, id })
      why.add(by ? said(by, fieldOf(table, placeOf(value)[0])!.did(it, there)) : `Later, ${it} was changed.`)
    }
    const again = [...wrote].filter(([value]) => mine.has(value) || (table === 'nodes' && hangsTogether(value, mine)))
    // Settings start again with another Model, so that says it all.
    const isModel = again.some(([value]) => value === 'modelId')
    for (const [value, by] of again) if (!isModel || !isSetting(value)) explain(value, by)
    // Also what nobody is known to have changed is not overwritten.
    if (!why.size) for (const value of differing(table, after, there)) if (mine.has(value)) explain(value, putBack.get(value))
    return [...why]
  }

  /** Why the Board would not be right after the change was taken back on it. */
  function whyBroken({ table, id, before: old, after }: Wrote): string[] {
    if (!old) return whyNeeded({ table, id })
    if (!after) {
      const gone = namedIn(table, old).filter((named) => named.needed && !board.get(named.table, named.id))
      if (gone.length) return gone.map((named) => whoDid(named, 'removed'))
    }
    if (table === 'links') {
      if (reaches(board.all('links'), old.to, old.from)) {
        return [`${words({ table: 'nodes', id: old.from }).it} now gets something from ${words({ table: 'nodes', id: old.to }).it}, so a Link between them would make a loop.`]
      }
      return inPorts(old.to).filter((each) => each.id !== id && each.row.port === old.port && (!takesMany(old.port) || (each.table === 'links' && each.row.from === old.from)))
        .map((each) => whoDid(each, 'made'))
    }
    if (table === 'attachedAssets') {
      return inPorts(old.nodeId).filter((each) => each.id !== id && each.row.port === old.port && (!takesMany(old.port) || (each.table === 'attachedAssets' && each.row.resultId === old.resultId)))
        .map((each) => whoDid(each, 'made'))
    }
    if (table === 'nodes' && after && after.modelId !== old.modelId) {
      const offered = old.modelId === null ? new Set<string>() : ports.get(old.modelId)
      return inPorts(id).filter((each) => since(each).wrote.size && !offered?.has(each.row.port))
        .map((each) => whoDid(each, 'made', `, and the Model it had before ${offered ? 'has' : 'may have'} no "${portLabel(each.row.port) ?? each.row.port}" input`))
    }
    // Only Assets reach a Port.
    if (table === 'results' && after?.status === 'kept' && old.status !== 'kept') {
      return board.naming({ table, id }).filter((each) => each.table === 'attachedAssets' && since(each).wrote.size).map((each) => whoDid(each, 'made'))
    }
    return []
  }

  /** What is in the Ports of a Node. */
  const inPorts = (nodeId: string) => board.naming({ table: 'nodes', id: nodeId })
    .filter((each) => (each.table === 'links' && each.row.to === nodeId) || each.table === 'attachedAssets') as Extract<Held, { table: 'links' | 'attachedAssets' }>[]

  /** Why a row cannot go: something that remains names it, apart from what goes with it. */
  function whyNeeded(place: Place, goes: ReadonlySet<string> = new Set()): string[] {
    const { it, isGenerated } = words(place)
    if (isGenerated) return [`${it} was generated, and generated Results are never removed.`]
    const naming = board.naming(place).filter((each) => !goes.has(keyOf(each)))
    if (place.table !== 'nodes') {
      return naming.map((each) => (each.table === 'runs' || each.table === 'results' ? `"${each.row.name}" was made from ${it}.` : whoDid(each, 'made')))
    }
    const generated = naming.filter((each) => each.table === 'results' && each.row.origin === 'generated')
    return [
      ...(generated.length ? [`${it} has ${generated.length === 1 ? 'a generated Result' : `${generated.length} generated Results`}, and those are never removed.`] : []),
      ...naming.filter((each) => !generated.includes(each)).map((each) => (each.table === 'runs' ? `Something is being generated on ${it}.` : whoDid(each, 'made'))),
    ]
  }

  for (const entry of entries) {
    const changes = wroteIn(entry)
    if (chosen.has(entry.id)) {
      const why = [...new Set(entry.undoable ? takeBack(changes.filter((change) => !isLeftByUndo(change))) : [whyNever(entry)])]
      if (!why.length) {
        plan.undone.push(entry)
        continue
      }
      const more = why.length - MOST_REASONS
      plan.stays.push({ entry, why: more > 1 ? [...why.slice(0, MOST_REASONS), `And ${more} more reasons like these.`] : why })
    }
    remember(entry, changes, since)
  }
  plan.writes = [...written.values()]
    .map(({ table, id }) => ({ table, id, before: now.get(table, id), after: board.get(table, id) }) as Wrote)
    .filter(({ before, after }) => !isDeepStrictEqual(before, after))
  return plan
}

const isSetting = (value: string): boolean => placeOf(value)[0] === 'settings'
/** Settings and a voice are chosen for a Model, and settings mean something else with another one. */
const hangsTogether = (later: string, mine: ReadonlySet<string>): boolean =>
  (mine.has('modelId') && (isSetting(later) || later === 'voice')) || (later === 'modelId' && [...mine].some(isSetting))

/** Whether taking this back can make the full text of a Node longer. */
const canLengthen = (changes: Wrote[]): boolean => changes.some(({ table, before, after }) => (
  (table === 'links' && before && !after) || (table === 'nodes' && before && after && before.text.length > after.text.length)
))

const said = (actor: Actor, what: string): string => `Later, ${actor.kind === 'agent' ? actor.name : 'you'} ${what}.`

function remember(entry: ActivityEntry, changes: Wrote[], since: (place: Place) => Since): void {
  for (const { table, id, before, after } of changes) {
    const row = since({ table, id })
    if (!before) row.made ??= entry.actor
    if (!after) row.removed ??= entry.actor
    const values = undidPart(entry) ? row.putBack : row.wrote
    for (const value of before && after ? differing(table, before, after) : valuesOf(table, (after ?? before)!)) {
      if (!values.has(value)) values.set(value, entry.actor)
    }
  }
}

/** Finds the words for rows, also for those that are gone, and for who did something to them. */
function remembered(board: Rehearsal, entries: ActivityEntry[]) {
  const lastSeen = new Map<string, Held['row']>()
  for (const entry of entries) {
    for (const change of wroteIn(entry)) if (!lastSeen.has(keyOf(change))) lastSeen.set(keyOf(change), (change.after ?? change.before)!)
  }
  const all = new Map<string, Since>()
  function since(place: Place): Since {
    const known = all.get(keyOf(place)) ?? { wrote: new Map(), putBack: new Map() }
    all.set(keyOf(place), known)
    return known
  }

  /** What to call a row, in quotes, and what somebody did who made or removed it. */
  function words({ table, id }: Place): { it: string; made: string; removed: string; isGenerated?: boolean } {
    const each = { table, id, row: board.get(table, id) ?? lastSeen.get(keyOf({ table, id })) } as Held | (Place & { row: undefined })
    const itOf = (of: Recorded, named: string) => words({ table: of, id: named }).it
    if (!each.row) return { it: 'something', made: 'added something', removed: 'deleted something' }
    if (each.table === 'links') {
      const [from, to] = [itOf('nodes', each.row.from), itOf('nodes', each.row.to)]
      return { it: `the Link from ${from} to ${to}`, made: `linked ${from} to ${to}`, removed: `unlinked ${from} from ${to}` }
    }
    if (each.table === 'attachedAssets') {
      const [asset, node] = [itOf('results', each.row.resultId), itOf('nodes', each.row.nodeId)]
      return { it: `${asset} in ${node}`, made: `put ${asset} into ${node}`, removed: `took ${asset} out of ${node}` }
    }
    const it = `"${each.table === 'nodes' ? nameOf(each.row) : 'name' in each.row ? each.row.name : ''}"`
    if (each.table !== 'results') return { it, made: `added ${it}`, removed: `deleted ${it}` }
    const { nodeId, origin } = each.row
    return { it, made: `added ${it}${nodeId ? ` to ${itOf('nodes', nodeId)}` : ''}`, removed: `removed ${it}`, isGenerated: origin === 'generated' }
  }

  function whoDid(place: Place, did: 'made' | 'removed', more = ''): string {
    const actor = since(place)[did]
    return actor ? said(actor, words(place)[did] + more) : `Later, ${words(place).it} was ${did === 'made' ? 'added' : 'removed'}${more}.`
  }
  return { since, words, whoDid }
}

/** Why undo passes over an entry whatever came after it. */
function whyNever(entry: ActivityEntry): string {
  const { changes } = entry
  if (changes.every(isLeftByUndo)) return 'Its Credits are spent, and what was generated stays.'
  if (changes.some(({ table, before }) => table === 'projects' && !before)) return 'A Project is not removed by undo. Delete it instead.'
  return 'It cannot be undone.'
}
