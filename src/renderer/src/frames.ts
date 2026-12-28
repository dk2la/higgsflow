/** Longer than anything that is played, in seconds. */
export const THE_END = 1e6

/** Shorter than a frame of any usual video lasts, in seconds. */
const SHORT = 1 / 130
/** What two times may differ by that mean the same one, in seconds. */
const SAME = 1e-5

/** How long the browser may say nothing about a frame. It says so within 30 ms, but never in a window that sleeps. */
const SILENCE_MS = 500
/** How long to wait for a frame at all. Seen was a second, on a computer that had far too much to do. */
const PATIENCE_MS = 3000
const LOOK_MS = 4

export const rest = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms) })

/** A frame of a video: when it begins and ends, in seconds. */
export interface Shown { begins: number; ends: number }

/** The frame a video gives at this moment. Right after a jump it may still be the one from before, see `Frames`. `null` before there is one. */
export function frameNow(video: HTMLVideoElement): Shown | null {
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null
  try {
    const frame = new VideoFrame(video)
    const [begins, length] = [frame.timestamp / 1e6, (frame.duration ?? 0) / 1e6]
    frame.close()
    return { begins, ends: begins + length }
  } catch {
    return null // The video says that it is open, but its first frame has not come yet.
  }
}

/** Whether a frame is the one at the place where the video is. Not so where a sound is longer than its picture. */
function covers(video: HTMLVideoElement, { begins, ends }: Shown): boolean {
  const { currentTime, duration } = video
  // The last frame ends where the video does.
  return begins < currentTime + SAME && (currentTime < ends || (currentTime > duration - SAME && currentTime < ends + 0.001))
}

/**
 * Goes through a video frame by frame. How long a frame lasts is not always told right, but when the one that is shown begins is. A
 * step back is therefore exact, and the first step on looks for the next frame.
 *
 * That a video has arrived somewhere (`seeked`) does not mean that its frame is there. The page hears the one from one thread of
 * the browser and gets the other from a second one, which on a busy computer is later. Until then the video gives the frame from
 * before. So a frame only counts once the browser said that it showed it after the jump.
 */
export class Frames {
  readonly #video: HTMLVideoElement
  readonly #changed: () => void
  /** Where the last jump went. `NaN` if the video played after it. */
  #place = NaN
  #jumpedAt = 0
  /** When the frame begins that the browser last said it showed. `null` until it did so after a jump. */
  #told: number | null = null
  /** How long a frame lasts, once two neighbours were seen. */
  #length: number | null = null
  /** How many steps are still on their way. */
  #steps = 0
  #last: Promise<void> = Promise.resolve()

  /** `changed` is called whenever another frame is on the screen while the video does not play. */
  constructor(video: HTMLVideoElement, changed = () => {}) {
    this.#video = video
    this.#changed = changed
    const told: VideoFrameRequestCallback = (_, { mediaTime, presentationTime }) => {
      if (presentationTime >= this.#jumpedAt) this.#told = mediaTime
      if (video.paused) changed()
      video.requestVideoFrameCallback(told)
    }
    video.requestVideoFrameCallback(told)
    video.addEventListener('seeking', ({ timeStamp }) => this.#jumped(timeStamp))
    video.addEventListener('play', () => { this.#place = NaN })
  }

  /** Stops, and shows the next frame or the one before. When a key is `held`, only once the last step is done, or it would run on after. */
  step(direction: 1 | -1, held = false): void {
    if (held && this.#steps) return
    this.#steps++
    this.#last = this.#last.then(() => this.#step(direction)).finally(() => { this.#steps-- })
  }

  /** Does something at once, or after the steps that are still on their way. */
  afterSteps(work: () => void): void {
    if (this.#steps) this.#last = this.#last.then(work)
    else work()
  }

  /**
   * Stops, and gives the moment of the frame that then stays on the screen, after everything that was asked for before. `null` if
   * the video gives none.
   */
  stop(): Promise<number | null> {
    const stopped = this.#last.then(async () => {
      const video = this.#video
      video.pause()
      let shown = await this.arrived()
      // When a video stops, one more frame may still come. After a jump to the one that was seen, that one stays.
      if (shown && (Number.isNaN(this.#place) || !covers(video, shown))) shown = await this.#show(shown.begins + 0.001)
      return shown && shown.begins
    })
    this.#steps++
    this.#last = stopped.then(() => {}).finally(() => { this.#steps-- })
    return stopped
  }

  /** Goes to a moment and gives the frame there, the last one for a moment after the end. `null` if it is not certain which one it is. */
  async at(moment: number): Promise<Shown | null> {
    const video = this.#video
    let shown: Shown | null
    let before: number
    do {
      before = video.currentTime
      // Right where a frame begins, the one before it may be shown.
      shown = await this.#show(Math.min(moment + 0.001, THE_END))
      // Some videos turn out to be longer than they said once their end was read.
    } while (shown && Math.abs(video.currentTime - before) > SAME)
    if (!shown || covers(video, shown)) return shown
    // The picture ends before the sound, or begins after it. Then no other frame may be between it and the moment.
    const between = await this.#show(shown.begins > video.currentTime ? 0 : (shown.ends + video.currentTime) / 2)
    return between?.begins === shown.begins ? between : null
  }

  /** Waits until the frame is there that belongs to the place of the video, and gives it. `null` if it does not come. */
  async arrived(): Promise<Shown | null> {
    const video = this.#video
    let since = performance.now()
    while (!video.error) {
      const waited = performance.now() - since
      if (video.seeking) since += waited
      else {
        const shown = frameNow(video)
        if (shown && this.#told !== null && Math.abs(this.#told - shown.begins) < SAME) return shown
        if (shown && waited > SILENCE_MS && covers(video, shown)) {
          this.#changed()
          return shown
        }
        if (waited > PATIENCE_MS) return null
      }
      await rest(LOOK_MS)
    }
    return null
  }

  async #step(direction: 1 | -1): Promise<void> {
    const video = this.#video
    video.pause()
    const from = await this.arrived()
    if (!from) return
    const shown = await (direction === 1 ? this.#next(from) : this.#show(Math.max(0, from.begins - 0.001)))
    const apart = shown ? Math.abs(shown.begins - from.begins) : 0
    if (apart) this.#length = Math.min(this.#length ?? Infinity, apart)
  }

  /**
   * Shows the frame after this one, or this one if it is the last. In a recording of a screen one may stand for minutes. So the
   * jumps grow until there is another, and then close in by halves on the first that is not this one.
   */
  async #next(from: Shown): Promise<Shown | null> {
    /** Until when it is certain that no other begins. */
    let same = from.begins + (this.#length ?? 0) * 1.25
    let shown: Shown | null
    for (let jump = SHORT; ; jump *= 2) {
      const time = same + jump
      shown = await this.#show(time)
      if (shown?.begins !== from.begins) break
      const isAtEnd = this.#video.currentTime < time - 0.0001
      if (isAtEnd) return shown
      same = time
    }
    let next = shown
    while (next && next.begins - same > SHORT) {
      const middle = (same + next.begins) / 2
      shown = await this.#show(middle)
      if (!shown) return null
      if (shown.begins > from.begins && shown.begins < next.begins) next = shown
      else same = middle
    }
    return next && shown?.begins !== next.begins ? this.#show(next.begins + 0.001) : next
  }

  #show(time: number): Promise<Shown | null> {
    const now = performance.now()
    this.#video.currentTime = time
    this.#jumped(now)
    return this.arrived()
  }

  /** Forgets what was shown before. Not for a jump to the same place, after which the browser shows nothing new. */
  #jumped(at: number): void {
    const { currentTime, paused } = this.#video
    if (Math.abs(currentTime - this.#place) < SAME) return
    this.#place = paused ? currentTime : NaN
    this.#jumpedAt = at
    this.#told = null
  }
}
