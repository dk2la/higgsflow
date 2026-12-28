import { expect, it } from 'vitest'
import { Turns } from '../../src/renderer/src/turns'

it('does one thing at a time, and what is late after everything else', async () => {
  const turns = new Turns()
  const said: string[] = []
  const take = (name: string, late?: boolean, fails?: boolean) => turns.take(async () => {
    said.push(name)
    await Promise.resolve()
    said.push(`${name} ends`)
    if (fails) throw new Error(name)
    return name
  }, late)

  const all = [take('damaged', true), take('first'), take('broken', false, true), take('second')]
  // What comes while something late waits still goes before it.
  const more = all[1]!.then(() => take('third'))
  expect(await Promise.allSettled([...all, more])).toMatchObject([
    { value: 'damaged' }, { value: 'first' }, { reason: { message: 'broken' } }, { value: 'second' }, { value: 'third' },
  ])
  expect(said).toEqual(['damaged', 'first', 'broken', 'second', 'third'].flatMap((name) => [name, `${name} ends`]))

  said.length = 0
  await Promise.all([take('first'), take('damaged', true), take('second')])
  expect(said.filter((each) => !each.endsWith('ends'))).toEqual(['first', 'second', 'damaged'])
})
