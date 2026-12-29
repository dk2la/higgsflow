import { expect, it } from 'vitest'
import { keepSame } from '../../src/shared/keepSame'

const board = () => ({ name: 'Film', nodes: [{ id: 'anna', settings: { mode: 'pro' } }, { id: 'max', settings: {} }], voice: null as string | null })

it('gives what was there before when nothing is different', () => {
  const before = board()
  expect(keepSame(before, board())).toBe(before)
  expect(keepSame(undefined, before)).toBe(before)
  expect(keepSame<string | null>('a', null)).toBeNull()
})

it('keeps each part that is no different', () => {
  const before = board()
  const now = { ...board(), voice: 'alder' }
  now.nodes[1] = { id: 'max', settings: { mode: 'fast' } }
  const kept = keepSame(before, now)
  expect(kept).toEqual(now)
  expect(kept).not.toBe(before)
  expect(kept.nodes[0]).toBe(before.nodes[0])
  expect(kept.nodes[1]).not.toBe(before.nodes[1])
  expect(before).toEqual(board())
})

it('takes nothing that only looks alike for the same', () => {
  expect(keepSame<object>({ a: undefined }, { b: undefined })).toEqual({ b: undefined })
  expect(keepSame<object>({ a: undefined }, { b: undefined })).toHaveProperty('b')
  expect(keepSame<object>([], {})).not.toBeInstanceOf(Array)
  expect(keepSame([1, 2, 3], [1, 2])).toEqual([1, 2])
  expect(keepSame([1, 2], [1, 2, 3])).toEqual([1, 2, 3])
  // Ports are kept without a prototype, so that one called "constructor" is only what was put in.
  expect(Object.getPrototypeOf(keepSame<object>(Object.assign(Object.create(null), { a: [1] }), Object.assign(Object.create(null), { a: [2] })))).toBeNull()
})
