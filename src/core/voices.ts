import type { Voice } from '../shared/types'
import type { RowStore } from './rows'

/** A voice as Higgsfield lists it. */
export interface ListedVoice extends Voice {
  /** The address of an example to listen to, or `null` if Higgsfield has none. */
  example: string | null
}

/** Where the core learns about voices: gives all there are. Handed to it from outside; may fail, for example with no connection. */
export type VoiceSource = () => Promise<ListedVoice[]>

export const NO_VOICES: VoiceSource = () => Promise.reject(new Error('There is no source of voices'))

/** Remembers the list. A voice that is no longer in it stays known by its last name, because Nodes and Results may use it. */
export async function rememberVoices(rows: RowStore, list: ListedVoice[]): Promise<void> {
  const known = new Map((await rows.all('voices')).map((voice) => [voice.id, voice]))
  const listed = new Map(list.map(({ id, name, type, example }, position) => [id, { name, type, example, listed: true, position }]))
  for (const [id, voice] of listed) {
    if (known.has(id)) await rows.update('voices', id, voice, known.get(id))
    else await rows.insert('voices', { id, ...voice, usedAt: null })
  }
  for (const [id, voice] of known) if (!listed.has(id)) await rows.update('voices', id, { listed: false }, voice)
}
