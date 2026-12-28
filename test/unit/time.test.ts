import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { everyMinuteOf, howLong } from '../../src/renderer/src/time'

const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000]

it.each([
  [0, 'under a minute'], [59 * SECOND, 'under a minute'], [MINUTE, '1 min'], [12 * MINUTE + 59 * SECOND, '12 min'], [HOUR, '1 h'],
  [HOUR + 5 * MINUTE, '1 h 5 min'], [23 * HOUR + 59 * MINUTE, '23 h 59 min'], [DAY, '1 day'], [2 * DAY + 3 * HOUR + 4 * MINUTE, '2 days 3 h'],
  // The clock of the Mac was put back.
  [-HOUR, 'under a minute'],
])('says how long %d milliseconds are: %s', (length, says) => expect(howLong(length)).toBe(says))

/** A page that can be hidden, with a clock in the hands of the test. */
class TestPage extends EventTarget {
  visibilityState = 'visible'
  becomes(state: string) { this.visibilityState = state; this.dispatchEvent(new Event('visibilitychange')) }
}
beforeEach(() => { vi.useFakeTimers({ now: 10 * DAY }) })
afterEach(() => { vi.useRealTimers() })

it('tells of each minute that is over since something began, and nothing in between', () => {
  const tell = vi.fn()
  // It began 90 seconds ago, so the next minute is over in 30.
  const stop = everyMinuteOf(10 * DAY - 90 * SECOND, new TestPage() as unknown as Document)(tell)
  vi.advanceTimersByTime(29 * SECOND)
  expect(tell).not.toHaveBeenCalled()
  vi.advanceTimersByTime(SECOND)
  expect(tell).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(10 * MINUTE)
  expect(tell).toHaveBeenCalledTimes(11)
  stop()
  expect(vi.getTimerCount()).toBe(0)
})

it('sets no timer while nobody sees the page, and is right at once when it is seen again', () => {
  const page = new TestPage()
  const tell = vi.fn()
  const stop = everyMinuteOf(10 * DAY, page as unknown as Document)(tell)
  page.becomes('hidden')
  expect(vi.getTimerCount()).toBe(0)
  tell.mockClear()
  vi.advanceTimersByTime(3 * HOUR)
  expect(tell).not.toHaveBeenCalled()
  page.becomes('visible')
  expect(tell).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(1)
  stop()
  page.becomes('hidden')
  page.becomes('visible')
  expect(tell).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})
