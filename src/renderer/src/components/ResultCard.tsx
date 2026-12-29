import { Check, FolderOpen, Maximize2, RotateCcw, SquareArrowOutUpRight, Trash2, Undo2, WandSparkles } from 'lucide-react'
import { memo, useId, type ReactNode } from 'react'
import type { Rows } from '../../../shared/changes'
import { isPlaceholder, opensInBlender } from '../../../shared/media'
import { lackingOf } from '../../../shared/runs'
import { setStatus } from '../actions/results'
import { openInBlender } from '../blender'
import { usePart } from '../copy'
import { showInFinder, useIsMissing } from '../files'
import { usePlayer, viewLarge } from '../player'
import { useCanPlay, usePreview } from '../previews'
import { useView } from '../view'
import { Media } from './Media'
import { CardControls } from './Player'
import { canBeWorkedOn, WorkMark, workOn } from './WorkOnResult'

/** `next` marks the one the K and X shortcuts decide about. */
export const ResultCard = memo(function ResultCard({ result, next, children }: { result: Rows['results']; next?: boolean; children?: ReactNode }) {
  const kept = result.status === 'kept'
  const view = () => viewLarge(result.id)
  const card = useId()
  const playing = usePlayer((player) => player.card === card)
  const canPlay = useCanPlay(result)
  const missing = useIsMissing(result.id)
  const lacking = usePart(({ jobs }) => lackingOf(result, jobs))
  const isCube = isPlaceholder(result)
  // In its place there is "Show in Finder".
  const unreadable = usePreview(result) === 'unreadable' && !missing
  // The cube is turned with the mouse.
  const opens = !isCube && !unreadable
  return (
    <div
      className={`result nodrag ${kept ? 'kept' : ''} ${next ? 'next' : ''}`}
      draggable={!isCube && result.status !== 'trashed'}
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
      {canPlay && <CardControls card={card} result={result} />}
      <div className="marks" onClick={opens ? view : undefined}>
        {kept && <span className="badge" title="Asset"><Check /></span>}
        {result.practice && <span className="pill" title="A placeholder that was made without Higgsfield. It took no credits.">Practice</span>}
        {lacking && <span className="pill" title={lacking}>Incomplete</span>}
        <WorkMark result={result} />
      </div>
      <div className="tools">
        {children}
        {!opens && <button className="icon" title="View large" onClick={view}><Maximize2 /></button>}
        {result.file && !unreadable && (
          <button className="icon" title="Show in Finder" onClick={() => void showInFinder({ resultId: result.id })}><FolderOpen /></button>
        )}
        {canBeWorkedOn(result) && (
          <button className="icon" title="Upscale or remove background" onClick={() => workOn(result)}><WandSparkles /></button>
        )}
        {opensInBlender(result) && (
          <button className="icon" title="Open in Blender" onClick={() => void openInBlender(result.id)}><SquareArrowOutUpRight /></button>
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
})
