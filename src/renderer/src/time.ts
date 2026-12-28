const isToday = (date: Date) => date.toDateString() === new Date().toDateString()

/** `medium` is with the seconds. */
export const clock = (at: number, timeStyle: 'short' | 'medium' = 'short'): string => new Date(at).toLocaleTimeString('en-GB', { timeStyle })

/** In the words of a clock, with the day if it is not today. */
export function timeOf(at: number): string {
  const date = new Date(at)
  if (isToday(date)) return `at ${clock(at)}`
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
