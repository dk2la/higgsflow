import { Box, FileX, VideoOff } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { mediaUrl } from '../../../shared/connection'
import { isPlaceholder, isVideo } from '../../../shared/media'
import type { Result } from '../../../shared/types'
import { checkFiles, showInFinder, useMissingFiles } from '../files'
import { usePreview } from '../previews'
import { KindIcon } from './kinds'
import { Playing } from './Player'
import { Turning } from './Viewer3d'

const FACES = ['', 'rotateY(180deg)', 'rotateY(90deg)', 'rotateY(-90deg)', 'rotateX(90deg)', 'rotateX(-90deg)']

/** PROTOTYPE ONLY: a cube to turn, for what the fake generator makes in place of a 3D model. */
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

/** What stands for a Result that has to be opened: a still picture, and the Result itself over it once it is. So nothing moves while it opens. */
function Still({ result, large, cannot, children }: { result: Result; large: boolean; cannot: ReactNode; children: ReactNode }) {
  const preview = usePreview(result)
  if (preview === 'unreadable') {
    return (
      <span className="missing">
        {cannot}
        {/* The large view, which opens at once, has this button for every Result. */}
        {!large && <button className="secondary" onClick={() => void showInFinder({ resultId: result.id })}>Show in Finder</button>}
      </span>
    )
  }
  return (
    <span className={`still kind-${result.kind}`}>
      {/* Without an address until it is made, which the Board waits for before it shows itself whole. */}
      <img src={preview?.url} alt={result.name} draggable={false} />
      {children}
    </span>
  )
}

const Picture = ({ result }: { result: Result }) => (
  <img src={mediaUrl(result.id)} alt={result.name} draggable={false} onError={() => void checkFiles()} />
)

const sayMissing = ({ length }: string[]) => (length === 1 ? 'File is missing' : `${length} files are missing`)

/** What a Result looks like. `playing` opens one that can be played or turned, instead of what stands for it. */
export function Media({ result, playing = false }: { result: Result; playing?: boolean }) {
  const missing = useMissingFiles(result.id)
  if (missing) return <span className="missing" title={`Not in the folder of the project: ${missing.join(', ')}`}><FileX />{sayMissing(missing)}</span>
  if (isVideo(result)) {
    return <Still result={result} large={playing} cannot={<><VideoOff />This Mac cannot play this video</>}>{playing && <Playing result={result} />}</Still>
  }
  if (isPlaceholder(result)) return <Cube seed={result.seed} />
  if (result.kind !== '3d') return <Picture result={result} />
  return <Still result={result} large={playing} cannot={<><Box />HiggsFlow cannot show this 3D model</>}>{playing && <Turning result={result} />}</Still>
}

/** The same, small. */
export function Thumb({ result }: { result: Result }) {
  const preview = usePreview(result)
  const missing = useMissingFiles(result.id)
  if (missing) return <span className="missing" role="img" aria-label={sayMissing(missing)}><FileX /></span>
  if (typeof preview === 'object') return <img src={preview.url} alt={result.name} draggable={false} />
  return result.kind === '3d' || isVideo(result) ? <KindIcon kind={result.kind} /> : <Picture result={result} />
}
