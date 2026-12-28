/**
 * Changes a page so that its videos can be made late, as on a computer that has too much to do. It runs in the page and uses nothing
 * from outside. Afterwards `late` says how many milliseconds after the video said that it is open its first frame comes, and the
 * others after it said that it has arrived. No video opens while `fails` is set, as if the graphics card had failed.
 */
export function letVideosBeLate(): void {
  const how = Object.assign(window as unknown as { late: { first: number; others: number }; fails: boolean }, { late: { first: 0, others: 0 }, fails: false })
  const Frame = window.VideoFrame
  /** What a video gives until then. */
  const held = new WeakMap<HTMLVideoElement, { frame: VideoFrame | null; until: number }>()
  const holds = (video: HTMLVideoElement) => performance.now() < (held.get(video)?.until ?? 0)
  window.VideoFrame = new Proxy(Frame, {
    construct(_, given: [HTMLVideoElement]) {
      const [video] = given
      if (!held.has(video)) held.set(video, { frame: null, until: performance.now() + how.late.first })
      if (!holds(video)) return new Frame(...given)
      const { frame } = held.get(video)!
      if (!frame) throw new DOMException('There is no frame yet', 'InvalidStateError')
      return frame.clone()
    },
  })
  const place = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')!
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    ...place,
    set(this: HTMLVideoElement, time: number) {
      if (how.late.others && this.readyState >= 2) {
        const before = { frame: holds(this) ? held.get(this)!.frame : new Frame(this), until: Infinity }
        held.set(this, before)
        this.addEventListener('seeked', () => { before.until = performance.now() + how.late.others }, { once: true })
        this.addEventListener('emptied', () => before.frame?.close(), { once: true })
      }
      place.set!.call(this, time)
    },
  })
  const { requestVideoFrameCallback } = HTMLVideoElement.prototype
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (told) {
    return requestVideoFrameCallback.call(this, (now, about) => {
      const tell = () => void (holds(this) ? setTimeout(tell, 5) : told(now, about))
      tell()
    })
  }
  const source = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
  Object.defineProperty(HTMLMediaElement.prototype, 'src', {
    ...source, set(this: HTMLMediaElement, src: string) { source.set!.call(this, how.fails ? 'blob:nothing' : src) },
  })
}
