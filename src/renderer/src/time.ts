const isToday = (date: Date) => date.toDateString() === new Date().toDateString()

/** "15:05", and `medium` with the seconds. */
export const timeOfDay = (at: number, timeStyle: 'short' | 'medium' = 'short'): string => new Date(at).toLocaleTimeString('en-GB', { timeStyle })

/** In the words of a clock, with the day if it is not today. */
export function timeOf(at: number): string {
  const date = new Date(at)
  if (isToday(date)) return `at ${timeOfDay(at)}`
  return `on ${date.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`
}

/** The day, as a heading over what was done on it. */
export function dayOf(at: number): string {
  const date = new Date(at)
  if (isToday(date)) return 'Today'
  const next = new Date(date)
  next.setDate(date.getDate() + 1)
  if (isToday(next)) return 'Yesterday'
  const isThisYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(!isThisYear && { year: 'numeric' }) })
}

const [MINUTE, HOUR, DAY] = [60_000, 60 * 60_000, 24 * 60 * 60_000]

/** How long something took so far, in two units at most: "under a minute", "12 min", "1 h 5 min", "2 days 3 h". */
export function howLong(length: number): string {
  if (length < MINUTE) return 'under a minute'
  const [days, hours, minutes] = [Math.floor(length / DAY), Math.floor((length % DAY) / HOUR), Math.floor((length % HOUR) / MINUTE)]
  const parts = days ? [`${days} ${days === 1 ? 'day' : 'days'}`, hours && `${hours} h`] : [hours && `${hours} h`, minutes && `${minutes} min`]
  return parts.filter(Boolean).join(' ')
}

/**
 * Tells of every full minute since `start`, for something on the page that says how long it has been going on. While nobody can see
 * the page there is no timer at all, and it tells as soon as somebody can. For `useSyncExternalStore`.
 */
export const everyMinuteOf = (start: number, page: Document) => (tell: () => void): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const wait = () => {
    clearTimeout(timer)
    if (page.visibilityState === 'hidden') return
    // If the clock was put back, this minute has not begun.
    timer = setTimeout(() => { tell(); wait() }, MINUTE - (Math.max(0, Date.now() - start) % MINUTE))
  }
  const seen = () => {
    if (page.visibilityState !== 'hidden') tell()
    wait()
  }
  wait()
  page.addEventListener('visibilitychange', seen)
  return () => {
    clearTimeout(timer)
    page.removeEventListener('visibilitychange', seen)
  }
}
