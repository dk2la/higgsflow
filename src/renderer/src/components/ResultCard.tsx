import { Check, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { Result } from '../../../shared/types'
import { setStatus, useStore } from '../store'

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

export const Media = ({ result }: { result: Result }) =>
  result.src ? <img src={result.src} alt={result.name} draggable={false} /> : <Cube seed={result.seed} />

/** `next` marks the one the K and X shortcuts decide about. */
export function ResultCard({ result, next, children }: { result: Result; next?: boolean; children?: ReactNode }) {
  const kept = result.status === 'kept'
  const view = () => useStore.setState({ viewing: result.id })
  return (
    <div
      className={`result nodrag ${kept ? 'kept' : ''} ${next ? 'next' : ''}`}
      draggable={result.src !== null && result.status !== 'trashed'} // a 3D cube turns instead
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'copy'
        event.dataTransfer.setData('text/plain', result.name)
        useStore.setState({ dragging: result })
      }}
      onDragEnd={() => useStore.setState({ dragging: null })}
    >
      {result.src ? (
        <button className="open" title="View large" onClick={view}>
          <Media result={result} />
        </button>
      ) : (
        <Media result={result} />
      )}
      {kept && <span className="badge" title="Asset"><Check /></span>}
      <div className="tools">
        {children}
        {result.status === 'trashed' ? (
          <button className="icon" title="Restore" onClick={() => setStatus(result.id, 'new')}><RotateCcw /></button>
        ) : (
          <>
            <button className="icon" title={kept ? 'Stop keeping' : 'Keep'} onClick={() => setStatus(result.id, kept ? 'new' : 'kept')}>
              {kept ? <Undo2 /> : <Check />}
            </button>
            <button className="icon" title="Move to Trash" onClick={() => setStatus(result.id, 'trashed')}><Trash2 /></button>
          </>
        )}
      </div>
    </div>
  )
}
