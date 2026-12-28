import { FileX } from 'lucide-react'
import { useState } from 'react'
import { mediaUrl } from '../../../shared/connection'
import type { Result } from '../../../shared/types'
import { checkFiles, useMissingFiles } from '../files'
import { KindIcon } from './kinds'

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

const Picture = ({ result }: { result: Result }) => (
  <img src={mediaUrl(result.id)} alt={result.name} draggable={false} onError={() => void checkFiles()} />
)

const sayMissing = ({ length }: string[]) => (length === 1 ? 'File is missing' : `${length} files are missing`)

/** What a Result looks like. */
export function Media({ result }: { result: Result }) {
  const missing = useMissingFiles(result.id)
  if (missing) return <span className="missing" title={`Not in the folder of the project: ${missing.join(', ')}`}><FileX />{sayMissing(missing)}</span>
  return result.kind === '3d' ? <Cube seed={result.seed} /> : <Picture result={result} />
}

/** The same, small. */
export function Thumb({ result }: { result: Result }) {
  const missing = useMissingFiles(result.id)
  if (missing) return <span className="missing" role="img" aria-label={sayMissing(missing)}><FileX /></span>
  return result.kind === '3d' ? <KindIcon kind={result.kind} /> : <Picture result={result} />
}
