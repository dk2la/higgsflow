import { Check, FolderOpen, Maximize2, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Rows } from '../../../shared/changes'
import { setStatus } from '../actions/results'
import { showInFinder } from '../files'
import { useView } from '../view'
import { Media } from './Media'

/** `next` marks the one the K and X shortcuts decide about. */
export function ResultCard({ result, next, children }: { result: Rows['results']; next?: boolean; children?: ReactNode }) {
  const kept = result.status === 'kept'
  const view = () => useView.setState({ viewing: result.id })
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
      {result.kind !== '3d' ? (
        <button className="open" title="View large" onClick={view}>
          <Media result={result} />
        </button>
      ) : (
        <Media result={result} />
      )}
      {kept && <span className="badge" title="Asset"><Check /></span>}
      <div className="tools">
        {children}
        {result.kind === '3d' && <button className="icon" title="View large" onClick={view}><Maximize2 /></button>}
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
