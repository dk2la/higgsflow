import { expect, it } from 'vitest'
import { listActions, type Core } from '../../src/core'
import { boardOf } from '../../src/shared/boardOf'
import { stepsOf, type Rows, type Snapshot, type Table } from '../../src/shared/changes'
import { inputPorts, takesMany } from '../../src/shared/ports'
import { CASES, forEveryAction, type Full } from './everyAction'
import { AGENT, ENOUGH, openTestCore, USER } from './helper'
import { fullProject, look, rowsOf, undo, undoPart, undoUntil } from './undoing'

type AllRows = Snapshot['rows']
type Changes = Awaited<ReturnType<Core['activity']>>[number]['changes']

/** Undo leaves alone what is remembered of Models and voices. */
function own(all: AllRows): Omit<AllRows, 'models' | 'voices'> {
  const { models: _models, voices: _voices, ...rows } = all
  return rows
}
const find = (rows: AllRows, table: Table, id: string) => (rows[table] as Rows[Table][]).find((row) => row.id === id)

/** All texts in a row, however deep, which can name other rows. */
const textsIn = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : []

/** The rows that a change is about: those it wrote, and those they name. */
function about(changes: Changes, ...times: AllRows[]): Set<string> {
  const known = new Set(times.flatMap((rows) => [...rows.nodes, ...rows.links, ...rows.results, ...rows.attachedAssets, ...rows.modelGroups].map(({ id }) => id)))
  return new Set(changes.flatMap(({ id, before, after }) => [id, ...textsIn(before).filter((text) => known.has(text)), ...textsIn(after).filter((text) => known.has(text))]))
}

/** Everything these changes did is still there: the values they wrote, the rows they added, and what they deleted is gone. */
function expectKept(changes: Changes, before: AllRows, after: AllRows): void {
  for (const { table, id, before: was, after: is } of changes) {
    const [row, now] = [find(before, table, id), find(after, table, id)]
    if (!row || !was || !is) expect(now).toEqual(row)
    else {
      const fields = Object.keys(is).filter((field) => JSON.stringify(is[field as 'id']) !== JSON.stringify(was[field as 'id']))
      const values = (of: typeof row) => fields.map((field) => [field, of[field as 'id']])
      expect(now && values(now)).toEqual(values(row))
    }
  }
}

/** No row names one that went away, and a Port that takes one thing has no more in it. */
function expectWhole(before: AllRows, after: AllRows): void {
  const ids = (rows: AllRows) => new Set([...rows.nodes, ...rows.results, ...rows.links, ...rows.runs].map(({ id }) => id))
  const there = ids(after)
  const gone = new Set([...ids(before)].filter((id) => !there.has(id)))
  const naming = Object.values(own(after)).flat().filter((row) => textsIn(row).some((text) => gone.has(text)))
  expect(naming).toEqual([])
  const inPorts = [...after.links.map(({ to, port }) => [to, port]), ...after.attachedAssets.map(({ nodeId, port }) => [nodeId, port])]
  const single = inPorts.filter(([, port]) => !takesMany(port!)).map(String)
  expect(single).toEqual([...new Set(single)])
}

/** What was put into Ports by these changes still reaches the Node, as far as it did. */
function portsInUse(rows: AllRows, projectId: string, changes: Changes): string[] {
  const board = boardOf(rows, projectId)
  return changes.flatMap(({ table, id }) => {
    const row = table === 'links' || table === 'attachedAssets' ? find(rows, table, id) as Rows['links'] | Rows['attachedAssets'] | undefined : undefined
    if (!row) return []
    const node = board.nodes.find((each) => each.id === ('to' in row ? row.to : row.nodeId))!
    const model = rows.models.find((each) => each.id === node.modelId)
    const port = inputPorts(node, model?.params ? { ...model, params: model.params, rules: [] } : undefined, board.links).find((each) => each.id === row.port)
    const isAsset = !('resultId' in row) || board.results.find((result) => result.id === row.resultId)!.status === 'kept'
    return port && !port.unsupported && isAsset ? [id] : []
  }).sort()
}

/** The same Project, but where the first Action made something, that takes the place of what was there of its kind. */
function withMade(full: Full, before: AllRows, after: AllRows): Full {
  const made = <T extends Table>(table: T) => (after[table] as Rows[T][]).filter(({ id }) => !find(before, table, id))
  const roles = { image: ['anna', 'max'], video: ['scene'], text: ['text'], audio: [], '3d': [] } as const
  const nodes = Object.fromEntries(made('nodes').flatMap(({ id, kind }) => roles[kind].map((role) => [role, id])))
  const result = made('results').find(({ kind }) => kind === 'image')?.id
  return { ...full, ...nodes, ...(result && { portrait: result, second: result }), ...(made('links')[0] && { link: made('links')[0]!.id }) }
}

const ACTIONS = listActions()
const UNDOABLE = ACTIONS.filter(({ undoable }) => undoable)

it.each(UNDOABLE)('undoes $name after any other Action, or says what was built on it, and never damages what came later', async ({ name }) => {
  const { fake, options } = forEveryAction()
  const core = await openTestCore(undefined, options)
  await core.refreshVoices()
  const full = { ...(await fullProject(core)), core, fake }
  const input = await CASES[name as keyof typeof CASES](full)
  const before = await rowsOf(core)
  expect(await core.run(AGENT, name, input)).toMatchObject({ ok: true })
  const after = await rowsOf(core)
  const [entry] = await core.activity(1)
  const part = { entries: [entry!.id] }
  const { projectId } = entry!

  // With nothing after it, it is as if it had never been done.
  await undoPart(core, part)
  expect(own(await rowsOf(core))).toEqual(own(before))
  await undo(core, projectId)
  expect(own(await rowsOf(core))).toEqual(own(after))

  const next = async () => { const { steps } = await core.snapshot(); return [full.film.id, null].map((id) => [id, stepsOf(steps, id).undo?.id] as const) }
  const start = await next()
  const goBack = async () => { for (const [id, step] of start) await undoUntil(core, id, step) }
  const outcomes: Record<string, 'undone' | 'stays'> = {}
  const roles = withMade(full, before, after)
  async function tryAfter(then: string): Promise<void> {
    const now = await rowsOf(core)
    const later = (await core.activity(20)).filter(({ id, state }) => id > entry!.id && state === 'done').flatMap(({ changes }) => changes)
    const { undone, stays, seen } = await look(core, part)
    outcomes[then] = undone.length ? 'undone' : 'stays'
    const said = `${name}, then ${then}`
    if (undone.length) {
      expect(stays, said).toEqual([])
      expect(await core.undoPart(USER, part, seen), said).toMatchObject({ ok: true })
      const rows = await rowsOf(core)
      expectKept(later, now, rows)
      expectWhole(now, rows)
      expect(portsInUse(rows, full.film.id, later), said).toEqual(expect.arrayContaining(portsInUse(now, full.film.id, later)))
      await undo(core, projectId)
    } else {
      const { why } = stays[0]!
      expect(why, said).not.toEqual([])
      // By a title, never by an id, and not one that nobody understands.
      for (const sentence of why) expect(sentence, said).toMatch(/^(?!.*([0-9a-f]{8}-|undefined|null|(added|deleted) something)).*"[^"]+".*\.$/)
      const [mine, theirs] = [about(entry!.changes, before, now), about(later, before, now)]
      expect([...mine].filter((id) => theirs.has(id)), `${said}: they have nothing to do with each other`).not.toEqual([])
      expect(await core.undoPart(USER, part, seen), said).toEqual({ ok: false, reason: 'Nothing of this can be undone.' })
    }
    expect(own(await rowsOf(core)), said).toEqual(own(now))
  }

  for (const { name: then } of UNDOABLE) {
    // Some cannot be done any more after the first, such as renaming what was deleted.
    const given = await Promise.resolve(CASES[then as keyof typeof CASES](roles)).catch(() => null)
    if (given && (await core.run(USER, then, given)).ok) await tryAfter(then)
    await goBack()
  }
  expect(outcomes[name === 'rename_project' ? 'add_node' : 'rename_project']).toBe('undone')

  // Generating stays whatever is undone, so it comes last.
  if (projectId === null) return
  for (const id of [roles.anna, full.scene]) await core.run(USER, 'generate', { id, credits: ENOUGH })
  await expect.poll(async () => (await rowsOf(core)).jobs.every(({ state }) => state === 'accepted')).toBe(true)
  await tryAfter('generate')
  for (const run of (await rowsOf(core)).runs) for (let count = 0; count < run.count; count++) await fake.finish(run.name)
  await expect.poll(async () => (await rowsOf(core)).runs.every(({ state }) => state === 'done')).toBe(true)
  await tryAfter('receive_result')
})
