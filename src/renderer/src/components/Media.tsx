import { Box, FileX, ImageOff, VideoOff, VolumeOff } from 'lucide-react'
import { useEffect, useState, type ReactNode, type SyntheticEvent } from 'react'
import { mediaUrl } from '../../../shared/connection'
import { isPlaceholder, isSound, isUnknown, isVideo } from '../../../shared/media'
import type { Result } from '../../../shared/types'
import { checkFiles, showInFinder, useMissingFiles } from '../files'
import { mayBeLarge, notLoaded, usePreview } from '../previews'
import { KindIcon } from './kinds'
import { Playing } from './Player'
import { Shape, Sound } from './Sound'
import { Turning } from './Viewer3d'

const FACES = ['', 'rotateY(180deg)', 'rotateY(90deg)', 'rotateY(-90deg)', 'rotateX(90deg)', 'rotateX(-90deg)']

/** A cube to turn, for what older versions made in place of a 3D model. */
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

/** In place of a file of a kind that cannot be shown or played. */
const Unreadable = ({ result, large }: { result: Result; large: boolean }) => (
  <span className="missing">
    {result.kind === '3d' ? <><Box />HiggsFlow cannot show this 3D model</>
      : result.kind === 'image' ? <><ImageOff />HiggsFlow cannot show this picture</>
      : result.kind === 'audio' ? <><VolumeOff />HiggsFlow cannot play this sound</> : <><VideoOff />This Mac cannot play this video{large && ', so it gives no frames'}</>}
    {/* The large view, which opens at once, has this button for every Result. */}
    {!large && <button className="secondary" onClick={() => void showInFinder({ resultId: result.id })}>Show in Finder</button>}
  </span>
)

/**
 * Says how wide a picture is for its height, once that is known. By that `styles.css` gives it a place of its own shape and shows behind it
 * what is transparent.
 */
function fit({ currentTarget: image }: SyntheticEvent<HTMLImageElement>): void {
  const { naturalWidth: width, naturalHeight: height } = image
  if (width && height) (image.closest<HTMLElement>('.still') ?? image).style.setProperty('--ratio', String(width / height))
}

const onErrorOf = (result: Result) => ({ currentTarget }: SyntheticEvent<HTMLImageElement>) => void notLoaded(result, currentTarget.src)

/** A still picture, and the video or 3D model over it once it is opened. So nothing moves while it opens. */
function Still({ result, children }: { result: Result; children: ReactNode }) {
  const preview = usePreview(result)
  return (
    <span className={`still kind-${result.kind}`}>
      {/* Without an address until it is made, which the Board waits for before it shows itself whole. */}
      <img
        src={typeof preview === 'object' ? preview.url : undefined} alt={result.name} draggable={false}
        onLoad={result.kind === 'video' ? fit : undefined} onError={onErrorOf(result)}
      />
      {children}
    </span>
  )
}

/**
 * Small unless it is shown `large`. That begins with what the Board shows, which is there at once and stays until the file is loaded.
 * Without an address until it is known whether there is a small one, like `Still`.
 */
function Picture({ result, large = false }: { result: Result; large?: boolean }) {
  const preview = usePreview(result)
  const { url, file } = typeof preview === 'object' ? preview : {}
  const [loaded, setLoaded] = useState<string>()
  useEffect(() => {
    if (!large || !file) return
    const image = new Image()
    image.src = file
    image.decode().then(() => setLoaded(file), checkFiles)
  }, [large, file])
  return <img src={mayBeLarge(result) ? loaded ?? url : mediaUrl(result.id)} alt={result.name} draggable={false} onLoad={fit} onError={onErrorOf(result)} />
}

const sayMissing = ({ length }: string[]) => (length === 1 ? 'File is missing' : `${length} files are missing`)

/** What a Result looks like. `playing` opens one that can be played or turned, instead of what stands for it. */
export function Media({ result, playing = false }: { result: Result; playing?: boolean }) {
  const preview = usePreview(result)
  const missing = useMissingFiles(result.id)
  if (missing) return <span className="missing" title={`Not in the folder of the project: ${missing.join(', ')}`}><FileX />{sayMissing(missing)}</span>
  if (preview === 'unreadable' || isUnknown(result)) return <Unreadable result={result} large={playing} />
  if (isVideo(result)) return <Still result={result}>{playing && <Playing result={result} />}</Still>
  if (isSound(result)) return <Sound result={result} playing={playing} />
  if (isPlaceholder(result)) return <Cube seed={result.seed} />
  return result.kind === '3d' ? <Still result={result}>{playing && <Turning result={result} />}</Still> : <Picture result={result} large={playing} />
}

/** The same, small. */
export function Thumb({ result }: { result: Result }) {
  const preview = usePreview(result)
  const missing = useMissingFiles(result.id)
  if (missing) return <span className="missing" role="img" aria-label={sayMissing(missing)}><FileX /></span>
  if (typeof preview === 'object' && !mayBeLarge(result)) {
    return preview.sound
      ? <Shape peaks={preview.sound.peaks} size="small" name={result.name} />
      : <img src={preview.url} alt={result.name} draggable={false} onLoad={result.kind === 'video' ? fit : undefined} onError={onErrorOf(result)} />
  }
  return result.kind === '3d' || isVideo(result) || isSound(result) || isUnknown(result) ? <KindIcon kind={result.kind} /> : <Picture result={result} />
}
