import { useState } from 'react'
import type { Result } from '../../../shared/types'
import { usePicture } from '../pictures'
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

function Picture({ result }: { result: Result }) {
  return <img src={usePicture(result.pictureId)} alt={result.name} draggable={false} />
}

/** What a Result looks like. */
export const Media = ({ result }: { result: Result }) => (result.pictureId ? <Picture result={result} /> : <Cube seed={result.seed} />)

/** The same, small. */
export const Thumb = ({ result }: { result: Result }) => (result.pictureId ? <Picture result={result} /> : <KindIcon kind={result.kind} />)
