import type { SoundShape } from '../../shared/sounds'
import { THE_END } from './frames'
import { closeMedia, Damaged, happens, openSound, playsToTheEnd, tryAgain } from './videos'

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

/** How much shorter a whole sound may be than its file says, in seconds. Seen was 0.13, from how sounds are packed. */
const TOLERANCE = 0.5
/** The same in bytes, for programs that count them wrong. */
const SLACK = 1024

/**
 * Whether nothing is missing from a sound of the user. One that was cut short often still plays, and is silent where the rest was.
 * One of a kind the app cannot play is let through: Higgsfield and other programs may take it.
 */
export async function isWholeSound(file: Blob): Promise<boolean> {
  const url = URL.createObjectURL(file)
  try {
    const sound = await tryAgain(() => openSound(url)).catch(() => 'unplayable' as const)
    if (typeof sound === 'string') return sound === 'unplayable'
    const { duration } = sound
    const plays = await playsToTheEnd(sound)
    closeMedia(sound)
    if (!plays || !duration || (await lacksBytes(file))) return false
    if (duration > LONGEST || (await guessesLength(file))) return true
    const whole = await decoded(await file.arrayBuffer())
    return !whole || whole.duration > duration - TOLERANCE
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The beginning of a file, each byte as one letter. */
const startOf = async (file: Blob): Promise<string> => String.fromCharCode(...new Uint8Array(await file.slice(0, 8).arrayBuffer()))

/** A WAV says how many bytes it has. When there are less, it just ends earlier. */
async function lacksBytes(file: Blob): Promise<boolean> {
  if (!(await startOf(file)).startsWith('RIFF')) return false
  const says = new DataView(await file.slice(4, 8).arrayBuffer()).getUint32(0, true)
  // One written while it was recorded does not know, and has the largest number there.
  return says < 0x7fff_0000 && says + 8 > file.size + SLACK
}

/** An MP3 or AAC need not say how long it is, and what the app then takes from its beginning can be far too long. */
const guessesLength = async (file: Blob): Promise<boolean> => /^(ID3|\xff)/.test(await startOf(file))

/** The shape and length of a sound, as JSON of a `SoundShape`. `null` if the app cannot play it. It is tried only once. */
export async function shapeOf(src: string): Promise<Blob | null> {
  const sound = await openSound(src)
  if (sound === 'unplayable') return null
  if (sound === 'damaged') throw new Damaged('A sound is damaged')
  const length = await lengthOf(sound)
  closeMedia(sound)
  const whole = length > LONGEST ? null : await decoded(await (await fetch(src)).arrayBuffer())
  const shape: SoundShape = whole ? { length: whole.duration, peaks: peaksOf(whole) } : { length, peaks: [] }
  return new Blob([JSON.stringify(shape)])
}

/** One that was written while it was recorded may not say how long it is before its end was reached. */
async function lengthOf(sound: HTMLAudioElement): Promise<number> {
  if (Number.isFinite(sound.duration)) return sound.duration
  sound.currentTime = THE_END
  await happens(sound, 'seeked')
  return Number.isFinite(sound.duration) ? sound.duration : sound.currentTime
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
