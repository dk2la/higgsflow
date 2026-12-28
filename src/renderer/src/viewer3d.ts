import { create } from 'zustand'
import type { Result } from '../../shared/types'
import { FIRST_VIEW, type View3d } from '../../shared/view3d'
import { act } from './actions/act'
import type { Controls } from './models3d'
import { library, sourceOf } from './pictures3d'
import { notRead } from './previews'

/** The 3D model that is shown large. How it is turned is only about looking: it is neither saved nor an Action. */
interface Viewer3d {
  /** `null` until it is open. */
  model: { faces: number; isIncomplete: boolean } | null
  colours: boolean
  /** What became of the view the user looks at. */
  view: 'new' | 'saving' | 'saved'
}
export const useViewer3d = create<Viewer3d>(() => ({ model: null, colours: true, view: 'new' }))

let open: { resultId: string; controls: Controls } | null = null

/** Shows a model on this canvas, for the user to turn, until what this returns is called. The canvas is of no use afterwards. */
export function openViewer(canvas: HTMLCanvasElement, result: Result): () => void {
  let isClosed = false
  let close = () => {}
  useViewer3d.setState({ model: null, view: 'new' })
  void (async () => {
    const source = sourceOf(result)
    if (!source) throw new Error('This format cannot be shown')
    const { Stage } = await library()
    if (isClosed) return
    const stage = await Stage.open(canvas, source)
    if (isClosed) return stage.close()
    const size = () => ({ width: Math.round(canvas.clientWidth * devicePixelRatio), height: Math.round(canvas.clientHeight * devicePixelRatio) })
    stage.resize(size())
    const controls = stage.control(canvas, () => { if (useViewer3d.getState().view !== 'new') useViewer3d.setState({ view: 'new' }) })
    controls.go({ ...FIRST_VIEW, colours: useViewer3d.getState().colours })
    const resized = new ResizeObserver(() => {
      if (!canvas.clientWidth) return
      stage.resize(size())
      controls.go(controls.view())
    })
    resized.observe(canvas)
    open = { resultId: result.id, controls }
    useViewer3d.setState({ model: { faces: stage.faces, isIncomplete: stage.isIncomplete } })
    close = () => {
      resized.disconnect()
      stage.close()
      if (open?.controls === controls) open = null
    }
  })().catch(() => { if (!isClosed) void notRead(result.id) })
  return () => {
    isClosed = true
    close()
  }
}

/** Goes from the view the user looks at to another one. */
function change(how: (view: View3d) => Partial<View3d>): void {
  if (!open) return
  const view = open.controls.view()
  open.controls.go({ ...view, ...how(view) })
}

export const turnBy = (degrees: number): void => change(({ turn }) => ({ turn: turn + degrees }))
export const zoomBy = (factor: number): void => change(({ zoom }) => ({ zoom: zoom * factor }))
/** Back to how it was when it was opened. */
export const showWhole = (): void => change(({ colours }) => ({ ...FIRST_VIEW, colours }))
export function switchColours(): void {
  const colours = !useViewer3d.getState().colours
  useViewer3d.setState({ colours, view: 'new' })
  change(() => ({ colours }))
}

/** Saves what the user sees as an Asset. */
export async function saveShown(): Promise<void> {
  if (!open || useViewer3d.getState().view !== 'new') return
  const { resultId, controls } = open
  useViewer3d.setState({ view: 'saving' })
  const isSaved = await act('save_view', { resultId, view: controls.view() })
  // Turned meanwhile, it is a new view already.
  if (open?.controls === controls && useViewer3d.getState().view === 'saving') useViewer3d.setState({ view: isSaved ? 'saved' : 'new' })
}

const KEYS: Record<string, (held: boolean) => void> = {
  arrowleft: () => turnBy(-15),
  arrowright: () => turnBy(15),
  '+': () => zoomBy(1.25),
  '=': () => zoomBy(1.25),
  '-': () => zoomBy(0.8),
  home: showWhole,
  c: (held) => { if (!held) switchColours() },
  s: (held) => { if (!held) void saveShown() },
}
/** Does what a key is for while a model is shown large. Says whether it is for anything. */
export function pressForViewer(key: string, held: boolean): boolean {
  const does = open && KEYS[key]
  does?.(held)
  return Boolean(does)
}
