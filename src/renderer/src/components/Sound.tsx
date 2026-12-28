import { memo, type ReactNode } from 'react'
import type { Result } from '../../../shared/types'
import { usePlayer } from '../player'
import { usePreview } from '../previews'
import { Playing, Position } from './Player'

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
const lengthOf = (seconds: number): string => toTheSecond(Math.max(1, Math.round(seconds)))
const toTheSecond = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** The part of a shape that was played, over all of it. */
function Played({ children }: { children: ReactNode }) {
  const part = usePlayer(({ time, length }) => (length ? time / length : 0))
  return <span className="played" aria-hidden style={{ clipPath: `inset(0 ${(1 - part) * 100}% 0 0)` }}>{children}</span>
}

function Time() {
  return <>{toTheSecond(usePlayer(({ time }) => Math.floor(time)))} / </>
}

/** The shape of a sound and its length, and how far it is while it is open. Shown large, the controls below tell that. */
export function Sound({ result, playing }: { result: Result; playing: boolean }) {
  const preview = usePreview(result)
  const sound = typeof preview === 'object' ? preview.sound : undefined
  const large = usePlayer(({ card }) => card === null) && playing
  const shape = <Shape peaks={sound?.peaks} size={large ? 'large' : 'card'} name={result.name} />
  return (
    <span className={`sound ${playing ? 'open' : ''}`}>
      <span className="shapes">{shape}{playing && <Played>{shape}</Played>}{large && <Position />}</span>
      {sound && !large && <span className="length">{playing && <Time />}{lengthOf(sound.length)}</span>}
      {playing && <Playing result={result} />}
    </span>
  )
}
