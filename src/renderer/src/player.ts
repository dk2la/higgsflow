import { create } from 'zustand'
import type { Rows } from '../../shared/changes'
import { act, newId } from './actions/act'
import { currentProject } from './copy'
import { tell as tellUser } from './core'
import { frameNow, Frames, THE_END } from './frames'
import { soundLength } from './previews'
import { closeMedia } from './videos'
import { useView } from './view'

/**
 * What plays in the window. There is one player, for sounds and videos alike, so that only one thing plays at a time: opening it
 * for one Result closes it for the one before. Where the user is, sound and loop are only about looking. They are neither
 * saved nor Actions.
 */
interface Player {
  /** The card whose Result plays in the place of its picture. Not set while a Result is shown large. */
  card: string | null
  playing: boolean
  /** In seconds. In a video that has stopped, when the frame on the screen begins. */
  time: number
  /** 0 until it is known. */
  length: number
  loop: boolean
  muted: boolean
  /** Which frame is being saved as a picture. */
  saving: 'shown' | 'last' | null
  /** When its last frame begins, once that was saved from here. */
  lastFrame: number | null
}
export const usePlayer = create<Player>(() => ({
  card: null, playing: false, time: 0, length: 0, loop: false, muted: false, saving: null, lastFrame: null,
}))

interface Open {
  media: HTMLMediaElement
  resultId: string
  /** `null` for a sound. */
  frames: Frames | null
}
let open: Open | null = null
/** How the next one begins. */
let begin = { time: 0, playing: false }

/** Plays a Result in its card. */
export function playInCard(card: string): void {
  begin = { time: 0, playing: true }
  usePlayer.setState({ card })
}

/** Shows a Result large. It goes on where its card was. The next variant plays from its start if the one before it did. */
export function viewLarge(id: string): void {
  const media = open?.media
  if (media && open?.resultId === id) begin = { time: media.currentTime, playing: !media.paused }
  else begin = { time: 0, playing: Boolean(useView.getState().viewing && media && (!media.paused || media.ended)) }
  usePlayer.setState({ card: null })
  useView.setState({ viewing: id })
}

const EVENTS = ['play', 'pause', 'ended', 'seeking', 'seeked', 'durationchange']

/** Makes an element the one that plays, until what this returns is called. The element then plays nothing any more. */
export function openPlayer(media: HTMLMediaElement, resultId: string): () => void {
  const tell = () => usePlayer.setState({
    playing: !media.paused,
    time: media instanceof HTMLVideoElement && media.paused && !media.seeking ? frameNow(media)?.begins ?? 0 : media.currentTime,
    length: Number.isFinite(media.duration) ? media.duration : soundLength(resultId),
  })
  const mine: Open = { media, resultId, frames: media instanceof HTMLVideoElement ? new Frames(media, tell) : null }
  open?.media.pause()
  open = mine
  usePlayer.setState({ saving: null, lastFrame: null })
  if (begin.time) media.currentTime = begin.time
  if (begin.playing) play(media)
  for (const event of EVENTS) media.addEventListener(event, tell)
  // On a busy computer a video leaves out its last frames and stays on an earlier one. Going to its end shows the last.
  const showEnd = () => { if (mine.frames && media.ended) media.currentTime = media.duration }
  media.addEventListener('pause', showEnd)
  let next = 0
  const follow = () => {
    if (!media.paused) tell()
    next = requestAnimationFrame(follow)
  }
  follow()
  tell()
  return () => {
    cancelAnimationFrame(next)
    for (const event of EVENTS) media.removeEventListener(event, tell)
    media.removeEventListener('pause', showEnd)
    closeMedia(media)
    if (open === mine) open = null
  }
}

/** It is refused when the player is closed at once, and when the file cannot be played, which the element tells too. */
const play = (media: HTMLMediaElement): void => void media.play().catch(() => {})

/** In the order in which it was asked for, also when frames asked for before are still on their way. */
function inTurn(work: (media: HTMLMediaElement) => void): void {
  if (!open) return
  const { media, frames } = open
  if (frames) frames.afterSteps(() => work(media))
  else work(media)
}

export const playOrPause = (): void => inTurn((media) => { if (media.paused) play(media); else media.pause() })
/** The element itself stops at the end. */
export const goTo = (time: number): void => inTurn((media) => { media.currentTime = Math.max(0, time) })
const jump = (seconds: number): void => inTurn((media) => { media.currentTime = Math.max(0, media.currentTime + seconds) })
export const step = (direction: 1 | -1, held = false): void => open?.frames?.step(direction, held)
export const switchLoop = (): void => usePlayer.setState(({ loop }) => ({ loop: !loop }))
export const switchSound = (): void => usePlayer.setState(({ muted }) => ({ muted: !muted }))

/** Saves the frame that is shown as a picture, which becomes an Asset. Stops first, so that the user sees which one it is. */
export const saveShownFrame = (): Promise<void> => save('shown')
/** Saves the last frame, wherever the user is. */
export const saveLastFrame = (): Promise<void> => save('last')

/** Whether the frame of a video that begins at this moment is among the Assets. */
export const isSaved = (results: Rows['results'][], video: string, moment: number | null): boolean =>
  results.some(({ status, cameFrom }) => status === 'kept' && cameFrom?.resultId === video && cameFrom.moment === moment)

async function save(which: 'shown' | 'last'): Promise<void> {
  const { saving, lastFrame } = usePlayer.getState()
  if (!open?.frames || saving) return
  const { resultId, frames } = open
  usePlayer.setState({ saving: which })
  const moment = which === 'shown' ? await frames.stop() : lastFrame
  // Another Result may be open by now.
  const isOpen = () => open?.frames === frames
  if (which === 'shown' && moment === null) {
    if (!isOpen()) return
    tellUser(['The frame that is shown could not be read. Try again.'])
    return usePlayer.setState({ saving: null })
  }
  const id = newId()
  if (!isSaved(currentProject().results, resultId, moment)) await act('save_frame', { id, resultId, moment: moment ?? undefined })
  if (!isOpen()) return
  const saved = currentProject().results.find((result) => result.id === id)?.cameFrom?.moment
  usePlayer.setState({ saving: null, ...(which === 'last' && { lastFrame: saved ?? lastFrame }) })
}

/** Clips are short, so a jump is too. */
const JUMP = 1

const KEYS: Record<string, (held: boolean) => void> = {
  space: (held) => { if (!held) playOrPause() },
  arrowleft: () => jump(-JUMP),
  arrowright: () => jump(JUMP),
  ',': (held) => step(-1, held),
  '.': (held) => step(1, held),
  home: () => goTo(0),
  end: () => goTo(THE_END),
  l: (held) => { if (!held) switchLoop() },
  m: (held) => { if (!held) switchSound() },
  s: (held) => { if (!held) void saveShownFrame() },
  'shift+s': (held) => { if (!held) void saveLastFrame() },
}
/** Does what a key is for while something is open to play. `held` when the key repeats by itself. Says whether it is for anything. */
export function pressForPlayer(key: string, held: boolean): boolean {
  const does = open && KEYS[key]
  does?.(held)
  return Boolean(does)
}
