import { expect, it } from 'vitest'
import type { Asked } from '../../src/core/run'
import type { Core } from '../../src/core'
import { accepted, pictureFile, USER } from '../core/helper'
import { sharedCore, startIn } from './helper'

const shared = sharedCore()

/** Claude Code takes at most 25,000 tokens. Ids need the most: one for about every two bytes. */
const MOST_BYTES = 30_000

async function together(core: Core, asked: Asked[]) {
  const outcome = await core.runTogether(USER, asked)
  if (!outcome.ok) throw new Error(outcome.reason)
}
const node = (projectId: string, id: string, kind: string, name: string, text = ''): Asked[] => [
  { action: 'add_node', input: { id, projectId, kind, name, x: 0, y: 0 } }, ...(text ? [{ action: 'write_text', input: { id, text } }] : []),
]

interface Part { form?: string; nodes: { id: string; name: string; gets?: string[]; problems?: unknown }[]; links?: { id: string }[]; more?: string }
/** Reads on as the answers say, until there is no more. Each has to stay small. */
async function readAll(agent: Awaited<ReturnType<typeof startIn>>['agent'], input: Record<string, unknown>): Promise<Part[]> {
  const parts: Part[] = []
  for (let next: Record<string, unknown> | null = input; next;) {
    const { text } = await agent.textOf('read_board', next)
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MOST_BYTES)
    const part = JSON.parse(text) as Part
    parts.push(part)
    const [, form, from] = /form "(\w+)" and from (\d+)/.exec(part.more ?? '') ?? []
    next = from ? { form, from: Number(from) } : null
  }
  return parts
}

it('gives a large Board in a short form, and all of it in parts', async () => {
  const { core, film, agent } = await startIn(shared(), 'Large')
  const [style, first, ...copies] = Array.from({ length: 120 }, () => crypto.randomUUID())
  const ids = [style!, first!, ...copies]
  await together(core, [
    ...node(film.id, style!, 'text', 'Style', 'rain'),
    ...node(film.id, first!, 'image', 'Anna', 'A woman in a red coat waits under a neon sign. '.repeat(20)),
    { action: 'link', input: { from: style, to: first } },
    // Quicker than linking each.
    ...copies.map((newId) => ({ action: 'duplicate_node', input: { id: first, newId } })),
  ])

  const short = await readAll(agent, {})
  expect(short).toHaveLength(1)
  expect(short[0]!.form).toBe('This is the short form. read_node gives everything about one Node.')
  expect(short.flatMap(({ nodes }) => nodes.map(({ id }) => id))).toEqual(ids)
  expect(short[0]!.nodes[1]).toEqual({ id: first, name: 'Anna', kind: 'image', gets: ['Style > prompt'] })

  const full = await readAll(agent, { form: 'full' })
  expect(full.length).toBeGreaterThan(1)
  expect(full.flatMap(({ nodes }) => nodes.map(({ id }) => id))).toEqual(ids)
  expect(full.flatMap(({ links }) => links!.map(({ id }) => id))).toEqual((await film.board()).links.map(({ id }) => id))
})

it('stays small whatever is on the Board, and gives a long text and many Results in parts', async () => {
  const { core, film, agent } = await startIn(shared(), 'Wild'.repeat(5000))
  const wild = '\u0001ж漢🎬"\n'.repeat(1000)
  const [hub, first, ...copies] = Array.from({ length: 160 }, () => crypto.randomUUID())
  const own = `${wild.repeat(5)}the end`
  await together(core, [
    ...node(film.id, hub!, 'image', wild, own),
    ...node(film.id, first!, 'text', wild, 'x'.repeat(1000)),
    ...copies.map((newId) => ({ action: 'duplicate_node', input: { id: first, newId } })),
    ...[first, ...copies].slice(0, 40).map((from) => ({ action: 'link', input: { from, to: hub } })),
  ])
  const path = await pictureFile('p.png')
  await together(core, Array.from({ length: 80 }, () => ({ action: 'add_picture', input: { nodeId: hub, path } })))

  expect((await readAll(agent, {})).length).toBeGreaterThan(1)
  await readAll(agent, { form: 'full' })

  const answers = async (field: 'text' | 'results', asked: 'textFrom' | 'resultsFrom', more: string) => {
    const got: unknown[] = []
    for (let next: number | undefined = undefined, first = true; first || next !== undefined; first = false) {
      const { text } = await agent.textOf('read_node', { id: hub, ...(next !== undefined && { [asked]: next }) })
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MOST_BYTES)
      const answer = JSON.parse(text) as Record<string, unknown>
      got.push(answer[field])
      const [, from] = new RegExp(`${asked} (\\d+)`).exec(String(answer[more] ?? '')) ?? []
      next = from === undefined ? undefined : Number(from)
    }
    return got
  }
  expect((await answers('text', 'textFrom', 'moreText')).join('')).toBe(own)
  expect((await answers('results', 'resultsFrom', 'moreResults')).flat()).toHaveLength(80)
})

it('lists many Projects in parts', async () => {
  const { core, film, agent } = await startIn(shared(), 'Many')
  const made = await Promise.all(Array.from({ length: 200 }, (_, index) => accepted<{ id: string }>(core, 'create_project', { name: `${index} ${'long name '.repeat(500)}` })))
  const ids: string[] = []
  for (let from: number | undefined = 0; from !== undefined;) {
    const { text } = await agent.textOf('list_projects', { from })
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MOST_BYTES)
    const { projects, more } = JSON.parse(text) as { projects: { id: string }[]; more?: string }
    ids.push(...projects.map(({ id }) => id))
    from = more === undefined ? undefined : Number(/from (\d+)/.exec(more)![1])
  }
  expect(ids).toEqual((await core.snapshot()).rows.projects.map(({ id }) => id))
  expect(ids).toEqual(expect.arrayContaining([film.id, ...made.map(({ id }) => id)]))
})
