import { partsOfMatroska, partsOfMp4, reading, TooManyParts, type Read } from './containers'

/**
 * Whether all of a video file is there. Its parts say how long they are, so one that was cut short has a part that goes on after its
 * end, or lacks the list of its frames, without which nobody can play it. This says nothing about whether this Mac can play it: only
 * the window can tell.
 */
export const isWholeVideo = (path: string, extension: string): Promise<boolean> =>
  reading(path, extension === 'mp4' || extension === 'mov' ? hasAllOfMp4 : hasAllOfMatroska)

/** The parts an MP4 file consists of. After the last one a program may have left something of its own, such as a line of text. */
const IN_MP4 = new Set(['ftyp', 'moov', 'mdat', 'moof', 'mfra', 'sidx', 'ssix', 'styp', 'emsg', 'prft', 'meta', 'uuid', 'free', 'skip', 'wide', 'pdin'])

async function hasAllOfMp4(read: Read, size: number): Promise<boolean> {
  const names = new Set<string>()
  const hasBoth = () => names.has('moov') && names.has('mdat')
  try {
    for await (const { name, end } of partsOfMp4(read, 0, size)) {
      if (end > size) return hasBoth() && !IN_MP4.has(name)
      names.add(name)
    }
  } catch (error) {
    if (!(error instanceof TooManyParts)) throw error
  }
  return hasBoth()
}

/** A short part that says what it is, and one with everything else. */
async function hasAllOfMatroska(read: Read, size: number): Promise<boolean> {
  let isFirst = true
  for await (const { name, end } of partsOfMatroska(read, 0, size)) {
    // Hardly any program puts something else in between, and then nothing says that it is cut.
    if (!isFirst) return name !== '18538067' || end <= size
    isFirst = false
  }
  return false
}
