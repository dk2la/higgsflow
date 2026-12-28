import { Camera, Check, Pause, Play, Repeat, StepBack, StepForward, Volume2, VolumeOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
import { freshUrl } from '../../../shared/connection'
import { isSound, isVideo } from '../../../shared/media'
import type { Result } from '../../../shared/types'
import { useProject } from '../copy'
import {
  goTo, isSaved, openPlayer, playInCard, playOrPause, saveLastFrame, saveShownFrame, step, switchLoop, switchSound, usePlayer,
} from '../player'
import { notRead } from '../previews'
import { NotNow } from '../videos'
import { Keys } from './Dialogs'

/** Plays the file of a Result, over whatever stands for it. What played before stops. A sound is only heard. */
export function Playing({ result }: { result: Result }) {
  const { id, name } = result
  const media = useRef<HTMLMediaElement>(null)
  const loop = usePlayer((player) => player.loop)
  const muted = usePlayer((player) => player.muted)
  useLayoutEffect(() => openPlayer(media.current!, id), [id])
  // From its first frame on it hides the still picture below it, which would be seen through one that is partly transparent.
  useEffect(() => {
    const video = media.current
    if (video instanceof HTMLVideoElement) video.requestVideoFrameCallback(() => { video.dataset.shown = '' })
  }, [id])
  const onError = ({ currentTarget }: SyntheticEvent<HTMLMediaElement>) => void notRead(id, new NotNow('A video or sound stopped', currentTarget))
  const src = useMemo(() => freshUrl(id), [id])
  const same = { src, loop, muted, preload: 'auto', onError }
  if (isSound(result)) return <audio ref={media as RefObject<HTMLAudioElement>} {...same} />
  return (
    <video
      ref={media as RefObject<HTMLVideoElement>} {...same} aria-label={name} playsInline
      crossOrigin="anonymous" // or its frames could not be read
    />
  )
}

const Control = ({ title, pressed, onClick, children }: { title: string; pressed?: boolean; onClick: () => void; children: ReactNode }) => (
  <button className="icon" title={title} aria-pressed={pressed} onClick={onClick}>{children}</button>
)

const PlayOrPause = ({ playing, onClick, keys = '' }: { playing: boolean; onClick: () => void; keys?: string }) => (
  <Control title={(playing ? 'Pause' : 'Play') + keys} onClick={onClick}>{playing ? <Pause /> : <Play />}</Control>
)

/** On a card: starts its Result in its place, stops it, and shows how far it is, unless the shape of a sound does. */
export function CardControls({ card, result }: { card: string; result: Result }) {
  const open = usePlayer((player) => player.card === card)
  const playing = usePlayer((player) => player.playing) && open
  return (
    <div className="card-player">
      <PlayOrPause playing={playing} onClick={() => (open ? playOrPause() : playInCard(card))} />
      {open && !isSound(result) && <Progress />}
    </div>
  )
}

function Progress() {
  const part = usePlayer(({ time, length }) => (length ? time / length : 0))
  return <span className="progress"><i style={{ scale: `${part} 1` }} /></span>
}

/** "0:02.04": hundredths tell the frames apart. */
export const toTheFrame = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(Math.floor((seconds % 60) * 100) / 100).toFixed(2).padStart(5, '0')}`

/** Where the user is, and where to jump. */
export function Position() {
  const { time, length } = usePlayer()
  return (
    <input
      type="range" aria-label="Position" min={0} max={length || 1} step="any" value={Math.min(time, length || 1)} disabled={!length}
      onChange={(event) => goTo(Number(event.target.value))}
    />
  )
}

/** Under a Result that is shown large. In a sound the user jumps on its shape. */
export function PlayerControls({ result }: { result: Result }) {
  const { playing, time, length, loop, muted } = usePlayer()
  return (
    <div className="player">
      <PlayOrPause playing={playing} onClick={playOrPause} keys=" (Space)" />
      {isVideo(result) && (
        <>
          <Control title="Previous frame (,)" onClick={() => step(-1)}><StepBack /></Control>
          <Control title="Next frame (.)" onClick={() => step(1)}><StepForward /></Control>
        </>
      )}
      {!isSound(result) && <Position />}
      <span className="time">{toTheFrame(time)} / {toTheFrame(length)}</span>
      <Control title="Loop (L)" pressed={loop} onClick={switchLoop}><Repeat /></Control>
      <Control title="Sound (M)" pressed={!muted} onClick={switchSound}>{muted ? <VolumeOff /> : <Volume2 />}</Control>
      {isVideo(result) && <SaveFrames video={result.id} />}
    </div>
  )
}

/** Saves frames of the video as pictures. A button says that it did as long as the picture is among the Assets. */
function SaveFrames({ video }: { video: string }) {
  const { playing, time, saving, lastFrame } = usePlayer()
  const { results } = useProject()
  const saved = { shown: !playing && isSaved(results, video, time), last: isSaved(results, video, lastFrame) }
  const button = (which: 'shown' | 'last', name: string, keys: string, onClick: () => Promise<void>) => (
    <button className="secondary" title={`${name} as a picture`} disabled={saving !== null || saved[which]} onClick={() => void onClick()}>
      {saved[which] ? <><Check />Saved to Assets</> : <><Camera />{saving === which ? 'Saving…' : <>{name}<Keys keys={keys} /></>}</>}
    </button>
  )
  return (
    <span className="save-frames">
      {button('shown', 'Save frame', 's', saveShownFrame)}
      {button('last', 'Save last frame', 'shift+s', saveLastFrame)}
    </span>
  )
}
