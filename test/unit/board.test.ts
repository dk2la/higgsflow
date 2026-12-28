import { describe, expect, it } from 'vitest'
import { fingerprint, fullText, isOutdated, linkedAssets, passedDown, problems, runParams } from '../../src/shared/board'
import { addLink, canLink, defaultPort, inputPorts } from '../../src/shared/ports'
import { SAMPLE_MODELS } from '../../src/shared/sampleModels'
import type { Board, BoardNode, Kind, Link, Model, Param, Result } from '../../src/shared/types'

const model = (id: string): Model => SAMPLE_MODELS.find((candidate) => candidate.id === id)!
const node = (id: string, kind: Kind, more: Partial<BoardNode> = {}): BoardNode => ({
  id, kind, name: id, text: '', modelId: null, settings: {}, voice: null, variants: 1, x: 0, y: 0, ...more,
})
const link = (from: string, to: string, port: string): Link => ({ id: `${from}-${to}-${port}`, from, to, port })
const result = (id: string, nodeId: string, more: Partial<Result> = {}): Result => ({
  id, nodeId, kind: 'image', status: 'kept', origin: 'generated', name: id, file: null, parts: [], practice: false, seed: 1, prompt: '',
  modelName: null, credits: 0, madeFrom: null, createdAt: 0, ...more,
})
const board = (more: Partial<Board>): Board => ({ nodes: [], links: [], results: [], ...more })

describe('passed-down text', () => {
  it('comes before the own text, through several levels', () => {
    const anna = node('anna', 'image', { text: 'Anna, red coat' })
    const it = board({
      nodes: [node('style', 'text', { text: 'soft light' }), node('people', 'text', { text: 'realistic' }), anna],
      links: [link('style', 'people', 'text'), link('people', 'anna', 'prompt')],
    })
    expect(fullText(it, anna)).toBe('soft light\n\nrealistic\n\nAnna, red coat')
    expect(passedDown(it, anna).map(({ from, text }) => [from.name, text])).toEqual([['people', 'soft light\n\nrealistic']])
  })
})

describe('ports', () => {
  const scene = node('scene', 'video')

  it('follow the model', () => {
    const labels = (id: string) => inputPorts(scene, model(id), []).map((port) => port.label)
    expect(labels('kling3_0')).toEqual(['prompt', 'first frame', 'last frame'])
    expect(labels('seedance_2_0')).toContain('image references')
  })

  it('keep a link the new model does not support, marked as such', () => {
    const ports = inputPorts(scene, model('kling3_0'), [link('anna', 'scene', 'image_references')])
    expect(ports.at(-1)).toMatchObject({ id: 'image_references', unsupported: true })
  })

  it('prefer references to frames', () => {
    expect(defaultPort(inputPorts(scene, model('seedance_2_0'), []), 'image')?.id).toBe('image_references')
    expect(defaultPort(inputPorts(scene, model('kling3_0'), []), 'image')?.id).toBe('start_image')
  })

  it('refuse another kind, a duplicate and a loop', () => {
    const [a, b] = [node('a', 'text'), node('b', 'text')]
    const text = inputPorts(a, undefined, [])[0]
    expect(canLink(a, b, text, [])).toBe(true)
    expect(canLink(a, a, text, [])).toBe(false)
    expect(canLink(a, b, text, [link('a', 'b', 'text')])).toBe(false)
    expect(canLink(b, a, text, [link('a', 'b', 'text')])).toBe(false)
    expect(canLink(node('c', 'image'), b, text, [])).toBe(false)
  })

  it('that take one file replace the old link', () => {
    const port = inputPorts(scene, model('kling3_0'), []).find((candidate) => candidate.id === 'start_image')!
    const links = addLink([link('anna', 'scene', 'start_image')], link('max', 'scene', 'start_image'), port)
    expect(links.map((each) => each.from)).toEqual(['max'])
  })
})

describe('running a node', () => {
  const anna = node('anna', 'image')
  const scene = node('scene', 'video', { text: 'She walks in' })

  it('sends every kept result to references, and the newest one to a frame', () => {
    const it = board({
      nodes: [anna, scene],
      links: [link('anna', 'scene', 'image_references'), link('anna', 'scene', 'start_image')],
      results: [
        result('front', 'anna'),
        result('side', 'anna'),
        result('bad', 'anna', { status: 'trashed' }),
        result('undecided', 'anna', { status: 'new' }),
      ],
    })
    const ids = Object.entries(linkedAssets(it, scene, model('seedance_2_0'))).map(([port, assets]) => [port, assets.map((asset) => asset.id)])
    expect(Object.fromEntries(ids)).toEqual({ image_references: ['front', 'side'], start_image: ['side'] })
  })

  it('sends an asset put straight into a port, without a link', () => {
    const withAsset = { ...scene, attached: { start_image: ['front'], image_references: ['front', 'side'] } }
    const it = board({
      nodes: [anna, withAsset],
      links: [link('anna', 'scene', 'image_references')],
      results: [result('front', 'anna'), result('side', 'elsewhere'), result('gone', 'anna', { status: 'trashed' })],
    })
    const values = runParams(it, withAsset, model('seedance_2_0'))
    expect(values).toMatchObject({ start_image: 'front', image_references: ['front', 'side'] })
    expect(problems(it, withAsset, model('seedance_2_0'))).toEqual([])
    const [unsupported] = problems(board({ ...it, links: [] }), withAsset, model('kling3_0'))
    expect(unsupported).toContain('has no "image references" input')
  })

  it('explains what is missing', () => {
    const linked = board({ nodes: [anna, scene], links: [link('anna', 'scene', 'start_image')] })
    expect(problems(linked, scene, model('kling3_0'))).toEqual(['Keep a result in "anna" first.'])
    const silent = node('silent', 'video')
    expect(problems(board({ nodes: [silent] }), silent, model('kling3_0'))).toEqual(['Write a prompt or link a text.'])
  })

  it("reports the model's own rules", () => {
    const fast = { ...scene, settings: { mode: 'fast', resolution: '1080p' } }
    expect(problems(board({ nodes: [fast] }), fast, model('seedance_2_0'))).toEqual(["Mode 'fast' supports only 480p and 720p."])
  })

  it('sends a setting of the Node only where the Model has one, so that nobody can put the place of a file into the rest', () => {
    const modal: Model = {
      id: 'modal', name: 'Modal', kind: 'image', rules: [],
      params: [
        { name: 'quality', type: 'string', default: 'low', required: false },
        { name: 'mask', type: 'object|null', default: null, required: false },
        { name: 'medias', type: 'array', default: null, required: false },
        { name: 'start_image', type: 'object|null', default: null, required: false },
      ],
    }
    // As it could be in a Project that somebody else exported.
    const settings = { quality: 'high', mask: '/Users/anna/secret.png', medias: '/Users/anna/secret.png', start_image: '/Users/anna/secret.png' }
    expect(runParams(board({}), node('a', 'image', { settings }), modal)).toEqual({ quality: 'high', mask: null, medias: null, start_image: null })
  })

  it('picks the mode that fits the links, unless the user set one', () => {
    const modal: Model = {
      id: 'modal', name: 'Modal', kind: 'video',
      params: [
        { name: 'prompt', type: 'string', default: null, required: true },
        { name: 'image_references', type: 'array', default: null, required: false },
        { name: 'mode', type: 'string', default: 't2v', required: false, enum: ['t2v', 'reference'] },
      ],
      rules: [
        { cel: 'params.mode != "t2v" || size(params.image_references) == 0', message: 't2v takes no references' },
        { cel: 'params.mode != "reference" || size(params.image_references) > 0', message: 'reference needs one' },
      ],
    }
    const linked = board({ nodes: [anna, scene], links: [link('anna', 'scene', 'image_references')], results: [result('front', 'anna')] })
    expect(runParams(linked, scene, modal).mode).toBe('reference')
    expect(runParams(board({ nodes: [scene] }), scene, modal).mode).toBe('t2v')
    expect(problems(linked, { ...scene, settings: { mode: 't2v' } }, modal))
      .toEqual(['t2v takes no references. Empty "image references" or set "mode" to "reference".'])
  })
})

describe('outdated', () => {
  const kling = model('kling3_0')
  const style = node('style', 'text', { text: 'rain' })
  const scene = node('scene', 'video', { text: 'She walks in' })
  const links = [link('style', 'scene', 'prompt')]
  const before = board({ nodes: [style, scene], links })
  const made = result('clip', 'scene', { kind: 'video', madeFrom: fingerprint(before, scene, kling) })

  it('is false until an input changes, even one passed down', () => {
    expect(isOutdated(before, scene, kling)).toBe(false)
    expect(isOutdated({ ...before, results: [made] }, scene, kling)).toBe(false)
    const changed = board({ nodes: [{ ...style, text: 'snow' }, scene], links, results: [made] })
    expect(isOutdated(changed, scene, kling)).toBe(true)
  })

  it('ignores the name and position', () => {
    const moved = { ...scene, name: 'Scene 1', x: 500 }
    expect(isOutdated(board({ nodes: [style, moved], links, results: [made] }), moved, kling)).toBe(false)
  })

  it('ignores that Higgsfield lists the settings of the Model in another order, or new ones', () => {
    const genre: Param = { name: 'genre', type: 'string', default: 'any', required: false }
    const listedAnew = { ...kling, params: [genre, ...kling.params.toReversed()] }
    const results = [made]
    expect(isOutdated({ ...before, results }, scene, listedAnew)).toBe(false)
    const longer = { ...scene, settings: { duration: 10 } }
    expect(isOutdated(board({ nodes: [style, longer], links, results }), longer, listedAnew)).toBe(true)
    const comedy = { ...scene, settings: { genre: 'comedy' } }
    expect(isOutdated(board({ nodes: [style, comedy], links, results }), comedy, listedAnew)).toBe(true)
  })

  it('goes by what a Result was upscaled from, however late that was', () => {
    const later = { ...scene, text: 'She runs in' }
    const newer = result('run', 'scene', { kind: 'video', madeFrom: fingerprint(board({ nodes: [style, later], links }), later, kling) })
    const large = { ...result('large', 'scene', { kind: 'video', madeFrom: made.madeFrom }), cameFrom: { resultId: 'clip' } }
    const cut = { ...result('cut', 'scene', { kind: 'video', madeFrom: made.madeFrom }), cameFrom: { resultId: 'large' } }
    const outdated = (results: Result[], now = scene) => isOutdated(board({ nodes: [style, now], links, results }), now, kling)
    // An older variant that is upscaled is not newer than the one that fits what the Node says now.
    expect(outdated([made, newer, large, cut], later)).toBe(false)
    expect(outdated([made, newer, large, cut])).toBe(true)
    // It stands for its original, also when that is in the Trash.
    expect(outdated([{ ...made, status: 'trashed' }, large])).toBe(false)
    expect(outdated([{ ...made, status: 'trashed' }, large], later)).toBe(true)
  })

  it('has nothing to do with a file of the user that was upscaled', () => {
    const own = result('own', 'scene', { kind: 'video', origin: 'file' })
    const large = { ...result('large', 'scene', { kind: 'video', madeFrom: null }), cameFrom: { resultId: 'own' } }
    expect(isOutdated({ ...before, results: [own, large] }, scene, kling)).toBe(false)
    expect(isOutdated({ ...before, results: [made, own, large] }, scene, kling)).toBe(false)
    // As a Project file that somebody made by hand could say it.
    const loop = [{ ...large, id: 'a', cameFrom: { resultId: 'b' } }, { ...large, id: 'b', cameFrom: { resultId: 'a' } }]
    expect(isOutdated({ ...before, results: loop }, scene, kling)).toBe(true)
  })
})
