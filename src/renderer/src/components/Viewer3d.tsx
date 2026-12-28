import { Camera, Check, Maximize, Palette } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import type { Result } from '../../../shared/types'
import { openViewer, saveShown, showWhole, switchColours, useViewer3d } from '../viewer3d'
import { Keys } from './Dialogs'

/** A 3D model to turn, over its still picture. */
export function Turning({ result }: { result: Result }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const isOpen = useViewer3d(({ model }) => model !== null)
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- its file never changes, and the row is a new object after every Action
  useLayoutEffect(() => openViewer(canvas.current!, result), [result.id])
  return <canvas ref={canvas} role="img" aria-label={`${result.name}, to turn`} data-open={isOpen} />
}

const count = (faces: number) => `${faces.toLocaleString('en-US')} ${faces === 1 ? 'face' : 'faces'}`

/** Under a 3D model that is shown large. */
export function ViewerControls() {
  const { model, colours, view } = useViewer3d()
  return (
    <div className="player">
      <button className="icon" title="Whole model (Home)" disabled={!model} onClick={showWhole}><Maximize /></button>
      <button className="icon" title="Colours (C)" aria-pressed={colours} disabled={!model} onClick={switchColours}><Palette /></button>
      <span className="about">
        {model ? count(model.faces) : 'Opening…'}
        {model?.isIncomplete && ' · some of its files are missing'}
      </span>
      <span className="about hint">Drag to turn, ⇧ drag to move, scroll to zoom</span>
      <button className="secondary" disabled={!model || view !== 'new'} onClick={() => void saveShown()}>
        {view === 'saved' ? <><Check />Saved to Assets</> : <><Camera />{view === 'saving' ? 'Saving…' : <>Save view<Keys keys="s" /></>}</>}
      </button>
    </div>
  )
}
