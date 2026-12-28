import { memo } from 'react'
import type { Result } from '../../../shared/types'
import { usePreview } from '../previews'

/** Bars for a sound of any length, few enough to be told apart where they are. */
const BARS = { small: 12, card: 45, large: 180 }

/** How loud a sound is from its beginning to its end. Flat while that is not known. */
export const Shape = memo(function Shape({ peaks = [], size, name }: { peaks: number[] | undefined; size: keyof typeof BARS; name: string }) {
  const count = BARS[size]
  const each = peaks.length / count
  return (
    <span className="shape" role="img" aria-label={name}>
      {Array.from({ length: count }, (_, bar) => (
        <i key={bar} style={{ height: `${Math.max(0, ...peaks.slice(bar * each, (bar + 1) * each)) * 100}%` }} />
      ))}
    </span>
  )
})

/** "0:06". A very short sound still takes a moment. */
const lengthOf = (seconds: number): string => clock(Math.max(1, Math.round(seconds)))
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** The shape of a sound, and its length. */
export function Sound({ result }: { result: Result }) {
  const preview = usePreview(result)
  const shape = typeof preview === 'object' ? preview.sound : undefined
  return (
    <span className="sound">
      <Shape peaks={shape?.peaks} size="card" name={result.name} />
      <span className="length">{shape && lengthOf(shape.length)}</span>
    </span>
  )
}
