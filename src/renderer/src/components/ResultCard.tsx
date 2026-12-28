import { Check, FolderOpen, Maximize2, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import type { Rows } from '../../../shared/changes'
import { isVideo } from '../../../shared/media'
import { setStatus } from '../actions/results'
import { showInFinder, useIsMissing } from '../files'
import { usePlayer, viewLarge } from '../player'
import { useCanPlay } from '../previews'
import { useView } from '../view'
import { Media } from './Media'
import { CardControls } from './Player'

/** `next` marks the one the K and X shortcuts decide about. */
export function ResultCard({ result, next, children }: { result: Rows['results']; next?: boolean; children?: ReactNode }) {
  const kept = result.status === 'kept'
  const view = () => viewLarge(result.id)
  const card = useId()
  const playing = usePlayer((player) => player.card === card)
  const canPlay = useCanPlay(result)
  const missing = useIsMissing(result.id)
  // A 3D cube is turned with the mouse, and in place of a video that cannot be played there is a button.
  const opens = result.kind !== '3d' && (!isVideo(result) || canPlay || missing)
  return (
    <div
      className={`result nodrag ${kept ? 'kept' : ''} ${next ? 'next' : ''}`}
      draggable={result.kind !== '3d' && result.status !== 'trashed'} // a 3D cube turns instead
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'copy'
        event.dataTransfer.setData('text/plain', result.name)
        useView.setState({ dragging: result })
      }}
      onDragEnd={() => useView.setState({ dragging: null })}
    >
      {opens ? (
        <button className="open" title="View large" onClick={view}>
          <Media result={result} playing={playing} />
        </button>
      ) : (
        <Media result={result} />
      )}
      {canPlay && <CardControls card={card} />}
      {kept && <span className="badge" title="Asset"><Check /></span>}
      <div className="tools">
        {children}
        {!opens && <button className="icon" title="View large" onClick={view}><Maximize2 /></button>}
        {result.file && (
          <button className="icon" title="Show in Finder" onClick={() => void showInFinder({ resultId: result.id })}><FolderOpen /></button>
        )}
        {result.status === 'trashed' ? (
          <button className="icon" title="Restore" onClick={() => void setStatus(result.id, 'new')}><RotateCcw /></button>
        ) : (
          <>
            <button className="icon" title={kept ? 'Stop keeping' : 'Keep'} onClick={() => void setStatus(result.id, kept ? 'new' : 'kept')}>
              {kept ? <Undo2 /> : <Check />}
            </button>
            <button className="icon" title="Move to Trash" onClick={() => void setStatus(result.id, 'trashed')}><Trash2 /></button>
          </>
        )}
      </div>
    </div>
  )
}
