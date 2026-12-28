import type { SoundShape } from '../../shared/sounds'
import { closeVideo, openMedia } from './videos'

/** What the window can do with a sound that is not being played. */

/** In seconds. All of a sound has to be in the memory at once to see its shape, and a longer one would take more than 300 MB. */
const LONGEST = 10 * 60
/** Enough for the widest place where a shape is shown. */
const PARTS = 360
/** What is not louder than this is silence, and not made to look like more. */
const SILENCE = 0.001

/** All of a sound. `null` for one that can only be played: the Mac helps with that, and not with this. */
const decoded = (content: ArrayBuffer): Promise<AudioBuffer | null> =>
  new OfflineAudioContext(1, 1, 44_100).decodeAudioData(content).catch(() => null)

/** The shape and length of a sound, as JSON of a `SoundShape`. `null` if the app cannot play it, or its file is not there. */
export async function shapeOf(src: string): Promise<Blob | null> {
  const sound = await openMedia(document.createElement('audio'), src)
  if (typeof sound === 'string') return null
  const { duration } = sound
  closeVideo(sound)
  const whole = duration > LONGEST ? null : await decoded(await (await fetch(src)).arrayBuffer())
  const shape: SoundShape = whole ? { length: whole.duration, peaks: peaksOf(whole) } : { length: duration, peaks: [] }
  return new Blob([JSON.stringify(shape)])
}

function peaksOf(sound: AudioBuffer): number[] {
  const channels = Array.from({ length: sound.numberOfChannels }, (_, channel) => sound.getChannelData(channel))
  const peaks = Array.from({ length: PARTS }, (_, part) => {
    const [from, to] = [part, part + 1].map((each) => Math.floor((sound.length * each) / PARTS)) as [number, number]
    let peak = 0
    for (const samples of channels) for (let at = from; at < to; at++) peak = Math.max(peak, Math.abs(samples[at]!))
    return peak
  })
  const loudest = Math.max(...peaks)
  return peaks.map((peak) => (loudest > SILENCE ? Math.round((peak / loudest) * 100) / 100 : 0))
}
