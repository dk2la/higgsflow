import { z } from 'zod'
import { Refusal } from '../core'
import { isCloned, voicesToChoose } from '../shared/voices'
import { MOST_BYTES, named, Room } from './size'
import { defineReading, findsIn, goOnFrom } from './tool'

export const searchVoices = defineReading({
  name: 'search_voices',
  description: 'Finds voices by words in their names, for Nodes whose Model speaks: read_model says "voice" of those. The ones used last come first. "mine" is on those the user cloned. choose_voice sets one on a Node. A Model with voices of its own does not take these: they are the values of its setting "voice".',
  input: z.strictObject({
    words: z.string().optional().describe('Words that all have to be in its name. Left out, all voices.'),
    from: goOnFrom.optional(),
  }),
  async read({ words, from }, core) {
    // The user may have cloned one a moment ago. Not in the middle of a list, which would then go on with others.
    const isRead = from ? true : await core.refreshVoices()
    const { usedLast, others } = voicesToChoose((await core.snapshot()).rows.voices)
    const all = [...usedLast, ...others]
    if (!all.length && !isRead) throw new Refusal('The voices could not be read from Higgsfield. Try again later.')
    const isFound = findsIn(words)
    const found = all.filter(({ name }) => isFound(name))
    const { shown: voices, next } = new Room(MOST_BYTES - 500).fill(found, (voice) => ({
      ...named(voice), ...(isCloned(voice) && { mine: true }), ...(usedLast.includes(voice) && { usedLast: true }),
    }), from)
    return { voices, ...(next !== null && { more: `${found.length - next} of ${found.length} voices are missing here. Ask again with from ${next}.` }) }
  },
})
