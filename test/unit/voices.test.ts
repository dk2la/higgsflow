import { describe, expect, it } from 'vitest'
import { misfits, problems, runParams } from '../../src/shared/board'
import type { Rows } from '../../src/shared/changes'
import { settingParams, takesVoice } from '../../src/shared/params'
import { shownSettings } from '../../src/shared/runs'
import type { Board, BoardNode, Result, Setting, Voice } from '../../src/shared/types'
import { isMissing, nameOfVoice, voicesToChoose } from '../../src/shared/voices'
import { recordedModel } from '../standIn'

const ANNA: Voice = { id: 'v-anna', name: 'Anna', type: 'element' }

/** An Audio Node of this Model that says "Hello", with this voice and a picture in its Port if asked for. */
function speech(modelId: string, voice: Voice | null, { settings = {}, picture = false }: { settings?: Record<string, Setting>; picture?: boolean } = {}) {
  const model = recordedModel(modelId)
  const node: BoardNode = {
    id: 'line', kind: 'audio', name: 'Line', text: 'Hello', modelId, settings, voice, variants: 1, x: 0, y: 0,
    ...(picture && { attached: { image_references: ['fox'] } }),
  }
  const fox = {
    id: 'fox', nodeId: '', kind: 'image', status: 'kept', origin: 'file', name: 'fox', file: null, parts: [], practice: false, seed: 0, prompt: '',
    modelName: null, credits: 0, madeFrom: null, createdAt: 0,
  } satisfies Result
  const all = [{ nodes: [node], links: [], results: [fox] } as Board, node, model] as const
  return { sent: runParams(...all), problems: problems(...all), misfits: misfits(...all) }
}

describe('the voice of a Model', () => {
  it('is needed, possible, in a list of its own or not there, going by its description', () => {
    const takes = (id: string) => takesVoice(recordedModel(id))
    expect(['qwen_audio_tts', 'text2speech_v2', 'elevenlabs_v4'].map(takes)).toEqual(['needed', 'needed', 'needed'])
    expect(['seed_audio', 'seed_audio_1_5'].map(takes)).toEqual(['possible', 'possible'])
    expect(['inworld_text_to_speech', 'sonilo_music', 'kling3_0'].map(takes)).toEqual([null, null, null])
    // One choice, not two settings of which one would be an id. A list of its own is a setting as any other.
    const settings = (id: string) => settingParams(recordedModel(id)).map(({ name }) => name)
    expect(settings('text2speech_v2')).not.toEqual(expect.arrayContaining(['voice_id']))
    expect(settings('text2speech_v2')).not.toEqual(expect.arrayContaining(['voice_type']))
    expect(settings('inworld_text_to_speech')).toContain('voice')
  })

  it('is sent as both values the Model asks for, or with the text where they belong together', () => {
    expect(speech('qwen_audio_tts', ANNA).sent).toMatchObject({ prompt: 'Hello', voice_id: 'v-anna', voice_type: 'element' })
    expect(speech('elevenlabs_v4', ANNA).sent.dialogue).toEqual([{ text: 'Hello', voice_id: 'v-anna', voice_type: 'element' }])
    expect(speech('seed_audio', null).sent).toMatchObject({ voice_id: null, voice_type: null })
    expect(speech('sonilo_music', ANNA).sent).toEqual({ duration: null, prompt: 'Hello', ...speech('sonilo_music', null).sent })
  })

  it('is asked for when the Model cannot do without', () => {
    expect(speech('qwen_audio_tts', null).problems).toEqual(['Set "voice" first.'])
    expect(speech('elevenlabs_v4', null).problems).toEqual(['Set "voice" first.'])
    expect(speech('text2speech_v2', null).problems).toEqual(['Set "voice" and "variant" first.'])
    expect(speech('inworld_text_to_speech', null).problems).toEqual(['Set "voice" first.'])
    expect(speech('seed_audio', null).problems).toEqual([])
    expect(speech('text2speech_v2', ANNA, { settings: { variant: 'minimax' } }).problems).toEqual([])
  })

  it('is named when the Model does not take it with what is in its Ports', () => {
    expect(speech('seed_audio', null, { picture: true }).misfits).toEqual([])
    expect(speech('seed_audio', ANNA, { picture: true }).misfits).toEqual([
      'A voice cannot be combined with an image reference. Empty "image references" or choose no voice.',
    ])
  })
})

describe('the list of voices', () => {
  const known = (id: string, name: string, more: Partial<Rows['voices']> = {}): Rows['voices'] => ({
    id, name, type: 'preset', example: null, listed: true, usedAt: null, position: 0, ...more,
  })

  it('begins with the few used last, and leaves out those that are gone', () => {
    const all = [...'abcdefgh'].map((id, index) => known(id, id, { usedAt: index < 7 ? index : null }))
    const { usedLast, others } = voicesToChoose([...all, known('gone', 'gone', { usedAt: 99, listed: false })])
    expect(usedLast.map(({ id }) => id).join('')).toBe('gfedc')
    expect(others.map(({ id }) => id).join('')).toBe('abh')
  })

  it('knows a voice by its last name, and as missing only when the list was read', () => {
    expect([isMissing(ANNA, []), nameOfVoice(ANNA, [])]).toEqual([false, 'Anna'])
    expect(isMissing(ANNA, [known('a', 'Alder')])).toBe(true)
    const renamed = known('v-anna', 'Anna, older', { listed: false })
    expect([isMissing(ANNA, [known('a', 'Alder'), renamed]), nameOfVoice(ANNA, [renamed])]).toEqual([true, 'Anna, older'])
    expect(isMissing(ANNA, [known('v-anna', 'Anna')])).toBe(false)
  })
})

it('shows how a Result was spoken by the name of the voice, never by its id', () => {
  const names = (id: string) => (id === 'v-anna' ? 'Anna' : undefined)
  expect(shownSettings({ prompt: 'Hello', voice_id: 'v-anna', voice_type: 'element', speech_rate: 1 }, names)).toEqual([['voice', 'Anna'], ['speech rate', '1']])
  expect(shownSettings({ dialogue: [{ text: 'Hello', voice_id: 'v-anna', voice_type: 'element' }], seed: 3 }, names)).toEqual([['voice', 'Anna'], ['seed', '3']])
  expect(shownSettings({ voice_id: 'v-other', voice_type: 'element' }, names)).toEqual([['voice', 'not known here']])
  // As older versions saved them, and as anybody could write them into a Project file.
  expect(shownSettings({ dialogue: ['Hello'], voice_id: null, voice_type: null }, names)).toEqual([])
})
