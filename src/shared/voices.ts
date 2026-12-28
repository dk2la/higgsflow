import type { Rows } from './changes'
import { takesVoice } from './params'
import type { BoardNode, Model, Voice } from './types'

type Known = Rows['voices']

/** Cloned by the user, not built into Higgsfield. */
export const isCloned = ({ type }: Voice): boolean => type === 'element'

/** What a chosen voice is called now, or was when Higgsfield last listed it. */
export const nameOfVoice = (voice: Voice, all: Known[]): string => all.find(({ id }) => id === voice.id)?.name ?? voice.name

/** Whether Higgsfield no longer lists a chosen voice. Unknown, and so not said, while no list was read. */
export const isMissing = (voice: Voice, all: Known[]): boolean =>
  all.some(({ listed }) => listed) && !all.some(({ id, listed }) => listed && id === voice.id)

export const missingVoice = (voice: Voice, all: Known[]): string => `The voice "${nameOfVoice(voice, all)}" is gone or belongs to another account. Choose another one.`

/** What to say when the voice a Node would speak with is missing. `null` if it is not. */
export const missingVoiceOf = ({ voice }: BoardNode, model: Model, all: Known[]): string | null =>
  voice && takesVoice(model) && isMissing(voice, all) ? missingVoice(voice, all) : null

/** More would be a list to search in again. */
const MOST_USED = 5

/** The voices to choose from: those used last, newest first, then the others as Higgsfield lists them. */
export function voicesToChoose(all: Known[]): { usedLast: Known[]; others: Known[] } {
  const listed = all.filter((voice) => voice.listed)
  const usedLast = listed.filter(({ usedAt }) => usedAt !== null).sort((a, b) => b.usedAt! - a.usedAt!).slice(0, MOST_USED)
  return { usedLast, others: listed.filter((voice) => !usedLast.includes(voice)) }
}
