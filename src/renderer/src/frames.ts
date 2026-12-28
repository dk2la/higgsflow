/** Shorter than a frame of any usual video lasts, in seconds. */
const SHORT = 1 / 130

/** When the frame a video shows begins, in seconds. Exact as soon as it has stopped or arrived somewhere. 0 before there is one. */
export function shownFrame(video: HTMLVideoElement): number {
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return 0
  const frame = new VideoFrame(video)
  frame.close()
  return frame.timestamp / 1e6
}

/**
 * Goes through a video frame by frame. The page is not told how long a frame lasts, but when the one that is shown begins. A step
 * back is therefore exact, and the first step on looks for the next frame in small steps.
 */
export class Frames {
  readonly #video: HTMLVideoElement
  /** How long a frame lasts, once two neighbours were seen. */
  #length: number | null = null
  /** How many steps are still on their way. */
  #steps = 0
  #last: Promise<void> = Promise.resolve()

  constructor(video: HTMLVideoElement) {
    this.#video = video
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

  /** Stops, and gives the moment of the frame that then stays on the screen, after everything that was asked for before. */
  stop(): Promise<number> {
    const stopped = this.#last.then(async () => {
      this.#video.pause()
      await this.#arrived()
      return shownFrame(this.#video)
    })
    this.#steps++
    this.#last = stopped.then(() => {}).finally(() => { this.#steps-- })
    return stopped
  }

  async #step(direction: 1 | -1): Promise<void> {
    const video = this.#video
    video.pause()
    await this.#arrived()
    const from = shownFrame(video)
    if (direction === -1) await this.#show(Math.max(0, from - 0.001))
    else {
      for (let time = from + (this.#length ?? 0) * 1.25 + SHORT; ; time += SHORT) {
        await this.#show(time)
        const isAtEnd = video.currentTime < time - 0.0001
        if (shownFrame(video) !== from || isAtEnd) break
      }
    }
    const apart = Math.abs(shownFrame(video) - from)
    if (apart) this.#length = Math.min(this.#length ?? Infinity, apart)
  }

  #show(time: number): Promise<void> {
    this.#video.currentTime = time
    return this.#arrived()
  }

  /** Waits until the video is where it was told to go. */
  async #arrived(): Promise<void> {
    while (this.#video.seeking) await new Promise((done) => this.#video.addEventListener('seeked', done, { once: true }))
  }
}
