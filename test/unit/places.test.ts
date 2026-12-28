import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Places } from '../../src/core/places'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** Asks for a place, and writes the name down when it is given. */
function queue(places: Places) {
  const inside: string[] = []
  const enter = (name: string) => places.take().then((free) => { inside.push(name); return free })
  return { inside, enter, settle: () => vi.advanceTimersByTimeAsync(0) }
}

it('gives a place that got free to whoever waits for the longest time, and only once', async () => {
  const places = new Places(2, 1000)
  const { inside, enter, settle } = queue(places)
  const [free] = await Promise.all([enter('a'), enter('b')])
  void enter('c')
  void enter('d')
  await settle()
  expect(inside).toEqual(['a', 'b'])
  free()
  free()
  await settle()
  expect(inside).toEqual(['a', 'b', 'c'])
})

it('counts what is on its way already, for which there is always a place', async () => {
  const places = new Places(2, 1000)
  const { inside, enter, settle } = queue(places)
  const all = [places.occupy(), places.occupy(), places.occupy()]
  void enter('a')
  all[0]!()
  await settle()
  expect(inside).toEqual([])
  all[1]!()
  await settle()
  expect(inside).toEqual(['a'])
})

it('does not let one that never ends hold up the others', async () => {
  const places = new Places(1, 1000)
  const { inside, enter } = queue(places)
  const free = await enter('a')
  void enter('b')
  void enter('c')
  await vi.advanceTimersByTimeAsync(999)
  expect(inside).toEqual(['a'])
  await vi.advanceTimersByTimeAsync(1)
  expect(inside).toEqual(['a', 'b'])
  // It ends after all. Its place was given away already.
  free()
  await vi.advanceTimersByTimeAsync(500)
  expect(inside).toEqual(['a', 'b'])
})
