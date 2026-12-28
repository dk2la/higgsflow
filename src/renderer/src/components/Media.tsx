import { FileX, VideoOff, VolumeOff } from 'lucide-react'
import { useState } from 'react'
import { mediaUrl } from '../../../shared/connection'
import { isSound, isVideo } from '../../../shared/media'
import type { Result } from '../../../shared/types'
import { checkFiles, showInFinder, useMissingFiles } from '../files'
import { usePreview } from '../previews'
import { KindIcon } from './kinds'
import { Playing } from './Player'
import { Shape, Sound } from './Sound'

const FACES = ['', 'rotateY(180deg)', 'rotateY(90deg)', 'rotateY(-90deg)', 'rotateX(90deg)', 'rotateX(-90deg)']

/** PROTOTYPE ONLY: a cube to turn, in place of a real 3D viewer. */
function Cube({ seed }: { seed: number }) {
  const [turn, setTurn] = useState({ x: -22, y: 32 })
  const hue = (seed * 47) % 360
  return (
    <div
      className="cube-stage nodrag"
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => {
        if (event.buttons) setTurn(({ x, y }) => ({ x: x - event.movementY, y: y + event.movementX }))
      }}
    >
      <div className="cube" style={{ transform: `rotateX(${turn.x}deg) rotateY(${turn.y}deg)` }}>
        {FACES.map((face, index) => (
          <i key={face} style={{ transform: `${face} translateZ(35px)`, background: `hsl(${hue} 55% ${28 + index * 6}%)` }} />
        ))}
      </div>
    </div>
  )
}

/** In place of a video or sound of a kind that cannot be played. */
const Unplayable = ({ result, large }: { result: Result; large: boolean }) => (
  <span className="missing">
    {isSound(result) ? <><VolumeOff />HiggsFlow cannot play this sound</> : <><VideoOff />This Mac cannot play this video{large && ', so it gives no frames'}</>}
    {/* The large view, which plays at once, has this button for every Result. */}
    {!large && <button className="secondary" onClick={() => void showInFinder({ resultId: result.id })}>Show in Finder</button>}
  </span>
)

/** A still picture, and the video over it once it is played. So nothing moves while that opens. */
function Video({ result, playing }: { result: Result; playing: boolean }) {
  const preview = usePreview(result)
  return (
    <span className="video">
      {/* Without an address until it is made, which the Board waits for before it shows itself whole. */}
      <img src={typeof preview === 'object' ? preview.url : undefined} alt={result.name} draggable={false} />
      {playing && <Playing result={result} />}
    </span>
  )
}

const Picture = ({ result }: { result: Result }) => (
  <img src={mediaUrl(result.id)} alt={result.name} draggable={false} onError={() => void checkFiles()} />
)

const sayMissing = ({ length }: string[]) => (length === 1 ? 'File is missing' : `${length} files are missing`)

/** What a Result looks like. `playing` opens one that can be played, instead of what stands for it. */
export function Media({ result, playing = false }: { result: Result; playing?: boolean }) {
  const preview = usePreview(result)
  const missing = useMissingFiles(result.id)
  if (missing) return <span className="missing" title={`Not in the folder of the project: ${missing.join(', ')}`}><FileX />{sayMissing(missing)}</span>
  if (preview === 'unreadable') return <Unplayable result={result} large={playing} />
  if (isVideo(result)) return <Video result={result} playing={playing} />
  if (isSound(result)) return <Sound result={result} playing={playing} />
  return result.kind === '3d' ? <Cube seed={result.seed} /> : <Picture result={result} />
}

/** The same, small. */
export function Thumb({ result }: { result: Result }) {
  const preview = usePreview(result)
  const missing = useMissingFiles(result.id)
  if (missing) return <span className="missing" role="img" aria-label={sayMissing(missing)}><FileX /></span>
  if (typeof preview === 'object') {
    return preview.sound
      ? <Shape peaks={preview.sound.peaks} size="small" name={result.name} />
      : <img src={preview.url} alt={result.name} draggable={false} />
  }
  return result.kind === '3d' || isVideo(result) || isSound(result) ? <KindIcon kind={result.kind} /> : <Picture result={result} />
}
