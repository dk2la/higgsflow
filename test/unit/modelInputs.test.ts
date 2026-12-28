import { describe, expect, it } from 'vitest'
import { misfits, plannedMode, problems, runParams } from '../../src/shared/board'
import { boardOf } from '../../src/shared/boardOf'
import { fittingMode, missingSettings, modeOfPorts, neededSettings, ruleMisfits, withFiles } from '../../src/shared/combinations'
import { settingParams } from '../../src/shared/params'
import { canLink, defaultPort, inputPorts, mediaPorts, takesMany } from '../../src/shared/ports'
import type { BoardNode, Kind, Link, MediaKind, Result, Setting } from '../../src/shared/types'
import { recordedModel, recordedModels } from '../standIn'

/** A Node of this Model called "scene", with what is in its Ports: that many Assets, or a Node with nothing kept yet. */
function scene(id: string, inside: Record<string, number | 'nothing kept'> = {}, settings: Record<string, Setting> = {}, text = 'She walks in', made: Partial<Result> = {}) {
  const described = recordedModel(id)
  const node = (name: string, kind: Kind): BoardNode => ({ id: name, kind, name, text: '', modelId: null, settings: {}, voice: null, variants: 1, x: 0, y: 0 })
  const to: BoardNode = { ...node('scene', described.kind), text, modelId: id, settings }
  const nodes = [to]
  const links: Link[] = []
  const results: Result[] = []
  for (const [port, count] of Object.entries(inside)) {
    const kind = inputPorts(to, described, []).find((each) => each.id === port)!.kind as MediaKind
    const from = node(`for ${port}`, kind)
    nodes.push(from)
    links.push({ id: port, from: from.id, to: to.id, port })
    for (let number = 1; number <= (count === 'nothing kept' ? 0 : count); number++) {
      results.push({
        id: `${port} ${number}`, nodeId: from.id, kind, status: 'kept', origin: 'generated', jobId: 'job', name: port, file: null, parts: [], seed: 1,
        prompt: '', practice: false, modelName: null, credits: 0, madeFrom: null, createdAt: 0, ...made,
      })
    }
  }
  const all = [{ nodes, links, results }, to, described] as const
  return { ports: inputPorts(to, described, []), sent: () => runParams(...all), problems: () => problems(...all), misfits: () => misfits(...all), planned: () => plannedMode(...all), toSet: () => missingSettings(described, runParams(...all), to.voice) }
}

describe('Ports', () => {
  it('are there for every picture and video a Model takes', () => {
    const { ports } = scene('intone')
    expect(ports.map(({ id, label, kind, many }) => [id, label, kind, many])).toEqual([
      ['prompt', 'prompt', 'text', true],
      ['character_images', 'character images', 'image', true],
      ['location_image', 'location image', 'image', false],
      ['video', 'video', 'video', false],
      ['audio_references', 'audio references', 'audio', true],
    ])
    expect(scene('video_upscale').ports.map(({ id, label, kind, many }) => [id, label, kind, many])).toEqual([['input_video', 'input video', 'video', false]])
    expect(['video', 'input_video', 'character_images', 'location_image'].map(takesMany)).toEqual([false, false, true, false])
  })

  it('take what fits, characters before the place', () => {
    const { ports } = scene('intone')
    expect((['image', 'video', 'audio'] as const).map((kind) => defaultPort(ports, kind)?.id)).toEqual(['character_images', 'video', 'audio_references'])
    const node = (id: string, kind: Kind): BoardNode => ({ id, kind, name: id, text: '', modelId: null, settings: {}, voice: null, variants: 1, x: 0, y: 0 })
    const video = ports.find(({ id }) => id === 'video')
    expect([canLink(node('clip', 'video'), node('it', 'video'), video, []), canLink(node('anna', 'image'), node('it', 'video'), video, [])]).toEqual([true, false])
  })

  it('are one for the text, however the Model wants it, so that a Link stays when the Model changes', () => {
    const [prompt, dialogue] = [scene('text2speech_v2').ports, scene('elevenlabs_v4').ports]
    expect(dialogue).toEqual([{ id: 'prompt', label: 'prompt', kind: 'text', many: true }])
    expect(dialogue).toEqual(prompt)
    // As earlier versions saved it.
    const link = { id: 'l', projectId: 'film', position: 0, from: 'text', to: 'line', port: 'dialogue' }
    expect(boardOf({ nodes: [], results: [], attachedAssets: [], links: [link] }, 'film').links).toEqual([{ ...link, port: 'prompt' }])
  })

  it('send one file or a list, as the Model wants it', () => {
    expect(scene('intone', { character_images: 2, location_image: 2, audio_references: 1 }).sent()).toMatchObject({
      character_images: ['character_images 1', 'character_images 2'], location_image: 'location_image 2', video: null,
    })
    expect(scene('video_upscale', { input_video: 1 }).sent()).toMatchObject({ input_video: 'input_video 1' })
  })
})

describe('the mode', () => {
  const modeOf = (...what: Parameters<typeof scene>) => scene(...what).sent().mode

  it('is the first that fits what is in the Ports, also when the Model has no default', () => {
    expect(modeOf('gemini_omni_flash_1_1')).toBe('text-to-video')
    expect(modeOf('gemini_omni_flash_1_1', { start_image: 1 })).toBe('image-to-video')
    expect(modeOf('gemini_omni_flash_1_1', { start_image: 1, end_image: 1 })).toBe('image-to-video')
    expect(modeOf('gemini_omni_flash_1_1', { image_references: 2 })).toBe('reference-to-video')
    expect(modeOf('seedance_2_5')).toBe('t2v')
    expect(modeOf('seedance_2_5', { video_references: 1 })).toBe('omni_reference')
    expect(modeOf('kling4_0', { start_image: 1 })).toBe('image-to-video')
    expect(modeOf('kling4_0', { image_references: 1, video_references: 1 })).toBe('reference-to-video')
    expect(scene('gemini_omni_flash_1_1', { start_image: 1 }).problems()).toEqual([])
  })

  it('is shown for the Links there are, also before anything is kept for them', () => {
    const planned = scene('seedance_2_5', { image_references: 'nothing kept' })
    expect(planned.planned()).toBe('omni_reference')
    // Nothing would be sent for the Link, so a Result made before it is not Outdated.
    expect(planned.sent().mode).toBe('t2v')
    expect(scene('seedance_2_5', { image_references: 'nothing kept' }, { mode: 't2v' }).planned()).toBe('t2v')
    expect(scene('kling_o3_flf').planned()).toBe('std')
  })

  it('stays as the user set it', () => {
    expect(modeOf('seedance_2_5', { video_references: 1 }, { mode: 'video_edit' })).toBe('video_edit')
    expect(modeOf('seedance_2_5', { image_references: 1 }, { mode: 't2v' })).toBe('t2v')
  })

  it('is not changed for a length or another setting, because it can cost more', () => {
    // 'std' takes 200 characters and 'pro' more. Only the user decides to pay for that.
    const long = scene('hunyuan3d_v3_1_text_to_3d', {}, {}, 'x'.repeat(201))
    expect(long.sent().mode).toBe('std')
    expect(long.problems()).toEqual([
      'The full text is 1 character too long: it has 201, and 200 is the most Hunyuan 3D v3.1 Text to 3D takes. Shorten it or set "mode" to "pro".',
    ])
    // Too long for a clip with a last frame, but that is the only mode which takes one.
    expect(modeOf('gemini_omni_flash_1_2', { start_image: 1, end_image: 1 }, { duration: 15 })).toBe('image-to-video')
    // Both modes take a video. The first one does not take the length, which is said before anything is paid.
    const clip = scene('gemini_omni_flash_1_2', { video_references: 1 }, { duration: 12 })
    expect(clip.sent().mode).toBe(modeOf('gemini_omni_flash_1_2', { video_references: 1 }))
    expect(clip.problems()).toEqual(['References, first/last frames and extensions support at most 10 seconds. Change "duration".'])
  })

  it('is not moved by any setting of any Model', () => {
    const moved: unknown[] = []
    const models = recordedModels().filter(modeOfPorts)
    expect(models.length).toBeGreaterThan(3)
    for (const model of models) {
      const settings = settingParams(model).filter(({ name }) => name !== 'mode')
        .flatMap(({ name, type, enum: options }) => (options ?? (type.startsWith('boolean') ? [true, false] : type.startsWith('integer') ? [1, 5, 10, 12, 15, 60] : ['any']))
          .map((value) => ({ [name]: value })))
      const base = Object.fromEntries(settings.flatMap(Object.keys).map((name) => [name, model.params.find((param) => param.name === name)!.default ?? null]))
      const counts = mediaPorts(model).reduce<Record<string, number>[]>((all, port) =>
        all.flatMap((each) => (port.many ? [0, 1, 2] : [0, 1]).map((count) => ({ ...each, [port.id]: count }))), [{}])
      for (const inside of counts) {
        const values = withFiles(model, { ...base, prompt: 'She walks in' }, inside)
        const mode = fittingMode(model, values)
        for (const setting of settings) if (fittingMode(model, { ...values, ...setting }) !== mode) moved.push([model.id, inside, setting])
      }
    }
    expect(moved).toEqual([])
  })
})

describe('a combination the Model does not take', () => {
  it('is named, with what to change', () => {
    expect(scene('magi_2', { start_image: 1, image_references: 2 }).misfits()).toEqual([
      '"first frame" and "last frame" cannot be combined with reference media. Empty "image references" or empty "first frame".',
    ])
    expect(scene('magi_2', { start_image: 1, end_image: 1, image_references: 1 }).misfits()).toEqual([
      '"first frame" and "last frame" cannot be combined with reference media. Empty "image references" or empty "first frame" and "last frame".',
    ])
    expect(scene('kling_o3_flf', { end_image: 1 }).misfits()).toEqual([
      '"last frame" requires "first frame". Add a picture to "first frame" or empty "last frame".',
    ])
    expect(scene('seedance_2_5', { image_references: 30, start_image: 1 }).misfits()).toEqual([
      'At most 30 images are allowed (counting "first frame" and "last frame"). Take 1 out of "image references" or empty "first frame".',
    ])
    expect(scene('minimax_hailuo', { start_image: 1, end_image: 1 }, { variant: 'minimax', resolution: '512' }).misfits()).toEqual([
      'Resolution \'512\' is incompatible with "last frame". Empty "last frame" or change "resolution".',
    ])
    expect(scene('intone', { character_images: 1, video: 1, audio_references: 1 }).misfits()).toEqual([
      'A video takes exactly one "audio references" item and no images. Empty "character images" or empty "video".',
    ])
  })

  it('can be mended by adding or by taking out, and both are said', () => {
    expect(scene('seedance_2_0', { audio_references: 1 }).misfits()).toEqual([
      '"audio references" require at least one image, video, "first frame", or "last frame". '
      + 'Add a picture to "image references", add a picture to "first frame" or empty "audio references".',
    ])
  })

  it('is found quickly, however much is in a Port', () => {
    const start = performance.now()
    expect(scene('seedance_2_0', { image_references: 20_000 }).misfits()[0]).toMatch(/Take 19991 out of "image references"\.$/)
    expect(performance.now() - start).toBeLessThan(5_000)
  })

  it('is also found when the Model lists its numbers as text', () => {
    // Its description has "10" among the values of an integer.
    expect(scene('minimax_hailuo', {}, { duration: '10', resolution: '1080' }).problems()).toEqual([
      "Resolution '1080' is not available for 10 second duration.",
    ])
  })

  it('is not blamed on a mode the user did not choose', () => {
    expect(scene('gemini_omni_flash_1_1', { start_image: 1, image_references: 1 }).misfits()).toEqual([
      'Gemini Omni Flash 1.1 does not take "image references" and "first frame" together. Empty "image references" or empty "first frame".',
    ])
    expect(scene('seedance_2_5', { image_references: 1 }, { mode: 't2v' }).misfits()).toEqual([
      'Mode \'t2v\' does not accept reference media. Empty "image references" or set "mode" to "omni_reference".',
    ])
    expect(scene('gemini_omni_flash_1_2', { start_image: 1, end_image: 1 }, { duration: 15 }).misfits()).toEqual([
      'References, first/last frames and extensions support at most 10 seconds. Empty "last frame" or change "duration".',
    ])
  })

  it('is seen before anything is generated for it', () => {
    const planned = scene('magi_2', { start_image: 'nothing kept', image_references: 'nothing kept' })
    expect(planned.misfits()).toHaveLength(1)
    expect(planned.problems()).toEqual([
      'Keep a result in "for start_image" first.', 'Keep a result in "for image_references" first.', planned.misfits()[0],
    ])
  })

  it('is not one while something is only still missing', () => {
    const empty = scene('ad_multiplier_v2')
    expect(empty.misfits()).toEqual([])
    expect(empty.problems()).toEqual(['Exactly one "video references" entry is required. Add a video to "video references".'])
    const silent = scene('intone', { audio_references: 1 })
    expect(silent.misfits()).toEqual([])
    expect(silent.problems()).toEqual(['"character images", or a video, are required. Add a picture to "character images" or add a video to "video".'])
    // The Model says so twice, as a requirement and as a rule.
    expect(scene('intone', { character_images: 1 }).problems()).toEqual(['Add: audio references.'])
    expect(scene('video_upscale', { input_video: 'nothing kept' }).problems()).toEqual(['Keep a result in "for input_video" first.'])
  })
})

describe('a text that is too long', () => {
  const speech = (text: string, variant?: string) => scene('text2speech_v2', {}, variant ? { variant } : {}, text)

  it('is said at once, with how much it is over and what else would help', () => {
    expect(speech('x'.repeat(6200), 'elevenlabs').misfits()).toEqual([
      'The full text is 1,200 characters too long: it has 6,200, and 5,000 is the most Text to Speech V2 takes. Shorten it or change "variant".',
    ])
    expect(speech('x'.repeat(12_000), 'minimax').misfits()[0]).toMatch(/^The full text is 2,000 characters too long: .* Shorten it or set "variant" to "seed_speech"\.$/)
    // No other setting takes this much.
    expect(speech('x'.repeat(15_001), 'seed_speech').misfits()[0]).toMatch(/^The full text is 1 character too long: .* Shorten it\.$/)
  })

  it('is counted as Higgsfield does, which took 5,000 smileys and refused 5,001', () => {
    expect(speech('😀'.repeat(5000), 'elevenlabs').misfits()).toEqual([])
    expect(speech('😀'.repeat(5001), 'elevenlabs').misfits()[0]).toMatch(/^The full text is 1 character too long: it has 5,001,/)
  })

  it('is not one while the Model could still take it', () => {
    expect(speech('x'.repeat(5000), 'elevenlabs').misfits()).toEqual([])
    // How much fits is not known before the user chose what is to speak it.
    expect(speech('x'.repeat(6000)).misfits()).toEqual([])
  })

  it('is not said of an empty one, nor when what it says is the reason, and is found quickly', () => {
    expect(scene('kling4_0', {}, {}, '').misfits()).toEqual([])
    const described = { ...recordedModel('sonilo_music'), rules: [{ cel: '!params.prompt.matches("<")', message: 'no tags in prompt' }] }
    const values = { prompt: 'a <b> song', duration: 10 }
    expect(ruleMisfits(described, values, {}, false)).toMatchObject([{ message: 'No tags in prompt.', isWrong: false }])
    const start = performance.now()
    expect(speech('x'.repeat(250_000), 'elevenlabs').misfits()[0]).toMatch(/^The full text is 245,000 characters/)
    expect(performance.now() - start).toBeLessThan(3_000)
  })
})

describe('what a Model requires', () => {
  it('is named as long as it is not set, unless the app chooses it', () => {
    const voice = scene('qwen_audio_tts')
    expect(voice.toSet()).toBe('Set "voice" first.')
    expect(voice.problems()).toEqual(['Set "voice" first.'])
    expect(voice.misfits()).toEqual([])
    expect(scene('fps_boost', { video_references: 1 }).toSet()).toBe('Set "fps" and "variant" first.')
    expect(scene('gemini_omni_flash_1_1').toSet()).toBeNull()
    expect(scene('seedance_2_5').toSet()).toBeNull()
  })

  it('is a text for a dialogue too', () => {
    expect(scene('elevenlabs_v4', {}, {}, '').problems()).toEqual(['Write a prompt or link a text.', 'Set "voice" first.'])
  })

  it('is one Result for each Job, whatever is set: the variants of the Node say how many', () => {
    // The app would fetch only one of them, and all are paid for.
    const [music, rain] = [scene('elevenlabs_music_v2_5', {}, { duration: 10, batch_size: 4 }), scene('mirelo_text_to_sfx_2', {}, { duration: 10, num_variants: 4 })]
    expect([music.sent().batch_size, rain.sent().num_variants]).toEqual([1, 1])
    for (const id of ['elevenlabs_music_v2_5', 'mirelo_text_to_sfx_2']) {
      expect(settingParams(recordedModel(id)).map(({ name }) => name)).not.toEqual(expect.arrayContaining([expect.stringMatching(/batch_size|num_variants/)]))
      expect(neededSettings(recordedModel(id)).map(({ name }) => name)).toEqual(['duration'])
    }
  })

  it('can be something the app does not support, which is all there is to say then', () => {
    const animation = 'Meshy Multi Animation needs "animation action ids", which HiggsFlow does not support. Choose another model.'
    expect(scene('meshy_multi_animation').misfits()).toEqual([animation])
    expect(scene('meshy_multi_animation').problems()).toEqual([animation])
    // Not marked as required: only a rule says so.
    const outfit = '"outfit preset ids" or "user outfit ids" is required. HiggsFlow does not support that. Choose another model.'
    expect(scene('nano_banana_2_ai_stylist', { image_references: 1 }).problems()).toEqual([outfit])
  })

  it('is not something the app does not support while the Model can do without', () => {
    // Its elements, shots and parts can be left out.
    for (const id of ['kling4_0', 'kling_o3_flf', 'magi_2', 'seedance_2_5', 'intone']) expect(scene(id).misfits(), id).toEqual([])
    expect(scene('tripo_remesh', { model_url: 1 }).problems()).toEqual([])
  })

  it('can be a picture by its address, which the app does not support', () => {
    const never = 'Exactly one of "image style url" or "multiview image urls" is required. HiggsFlow does not support that. Choose another model.'
    expect(scene('meshy_n1_retexture', { model_url: 1 }).misfits()).toEqual([never])
    // Whoever set one in an earlier version, or in a Project file, does not send it.
    const settings = { texture_image_url: 'https://example.com/wood.png', texture_model: 'meshy-n1' }
    const figure = scene('meshy_t2_text_to_3d', {}, settings)
    expect(figure.sent()).toMatchObject({ texture_model: 'meshy-n1', texture_image_url: null })
    expect(figure.problems()).toEqual(['"texture model"=meshy-n1 requires "texture image url". HiggsFlow does not support "texture image url".'])
    // It can do without one.
    expect(scene('meshy_t2_text_to_3d').problems()).toEqual([])
    expect(scene('meshy_v7_retexture', { model_url: 1 }).problems()).toEqual([
      '"text style prompt" or "image style url" is required. HiggsFlow does not support "image style url".',
    ])
    expect(scene('meshy_v7_retexture', { model_url: 1 }, { text_style_prompt: 'old wood' }).problems()).toEqual([])
  })

  it('is not there when its text was emptied again', () => {
    const emptied = scene('meshy_v7_retexture', { model_url: 1 }, { text_style_prompt: '' })
    expect(emptied.sent().text_style_prompt).toBeNull()
    expect(emptied.problems()).toHaveLength(1)
    expect(scene('image_to_3d', { image_references: 1 }, { texture_prompt: '' }).problems()).toEqual([])
  })

  it('is not a prompt when the Model can do without one, or must', () => {
    expect(scene('autosprite', { image_references: 1 }, {}, '').problems()).toEqual([])
    expect(scene('autosprite', {}, {}, ' ').sent().prompt).toBeNull()
    expect(scene('intone', {}, {}, '').sent().prompt).toBe('')
    expect(scene('magi_2', {}, {}, '').problems()).toEqual(['Write a prompt or link a text.'])
  })
})

describe('a Model that changes a 3D model', () => {
  const rigged = (made: Partial<Result>) => scene('3d_rigging', { model_url: 1 }, {}, '', { name: 'robot.glb', ...made })

  it('takes one that Higgsfield generated, also as a copy on another Node', () => {
    expect(rigged({}).ports.map(({ id, label, kind, many }) => [id, label, kind, many])).toEqual([['model_url', '3D model', '3d', false]])
    expect(rigged({}).problems()).toEqual([])
    expect(rigged({ origin: 'file' }).problems()).toEqual([])
    expect(rigged({}).sent()).toMatchObject({ model_url: 'model_url 1' })
  })

  it('says at once that it cannot get a file of the user', () => {
    const own = '"robot.glb" is a file of your own, and Higgsfield’s CLI cannot upload 3D models. Use one that Higgsfield generated.'
    expect(rigged({ origin: 'file', jobId: null }).misfits()).toEqual([own])
    expect(rigged({ origin: 'file', jobId: null }).problems()).toEqual([own])
    // Pictures can be uploaded.
    expect(scene('image_to_3d', { image_references: 1 }, {}, '', { origin: 'file', jobId: null }).problems()).toEqual([])
  })
})
