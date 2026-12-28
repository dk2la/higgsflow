import { fakePicture } from '../../src/shared/fake'
import type { BoardNode, Link, Model, ModelGroup, Result } from '../../src/shared/types'

/**
 * What the prototype kept in the browser storage, made the way its own code did (`store.ts` and `example.ts` at d08319e).
 * Its Results held the picture itself.
 */
export type PrototypeResult = Omit<Result, 'file' | 'parts' | 'practice'> & { src: string | null }
type PrototypeNode = Omit<BoardNode, 'voice'>
export interface PrototypeProject { id: string; name: string; nodes: PrototypeNode[]; links: Link[]; results: PrototypeResult[] }
export interface PrototypeState {
  projects: PrototypeProject[]
  projectId: string
  groups: ModelGroup[]
  details: Record<string, Model>
}

export const prototypeNode = (id: string, kind: BoardNode['kind'], name: string, x: number, y: number, more: Partial<PrototypeNode> = {}): PrototypeNode => ({
  id, kind, name, x, y, text: '', modelId: null, settings: {}, variants: 1, ...more,
})
export const prototypeResult = (id: string, nodeId: string, name: string, more: Partial<PrototypeResult> = {}): PrototypeResult => ({
  id, nodeId, kind: 'image', status: 'new', origin: 'generated', name, seed: 1, src: `data:image/png,${id}`, prompt: '', modelName: null,
  credits: 0, madeFrom: null, createdAt: 0, ...more,
})

export function prototypeExample(): PrototypeProject {
  const portrait = (id: string, nodeId: string, name: string, seed: number, status: Result['status']) =>
    prototypeResult(id, nodeId, name, { status, origin: 'file', seed, src: fakePicture('image', seed, name, '1:1'), modelName: 'GPT Image 2.5' })
  return {
    id: 'example',
    name: 'Example: rainy city',
    nodes: [
      prototypeNode('characters', 'text', 'Characters', 0, 0, { text: 'Realistic, soft evening light, same film look for everyone.' }),
      prototypeNode('anna', 'image', 'Anna', 340, -260, { modelId: 'gpt_image_2_5', text: 'Anna, 28, short dark hair, red raincoat.', variants: 2 }),
      prototypeNode('max', 'image', 'Max', 340, 400, { modelId: 'gpt_image_2_5', text: 'Max, 35, beard, grey hoodie, headphones.' }),
      prototypeNode('scenario', 'text', 'Scenario', 0, 420, { text: 'Anna runs for the last tram in the rain. Max holds the door open for her.' }),
      prototypeNode('scene', 'video', 'Scene 1', 720, 130, { modelId: 'seedance_2_0', text: 'Slow camera push along the platform.' }),
    ],
    links: [
      { id: 'l1', from: 'characters', to: 'anna', port: 'prompt' },
      { id: 'l2', from: 'characters', to: 'max', port: 'prompt' },
      { id: 'l3', from: 'scenario', to: 'scene', port: 'prompt' },
      { id: 'l4', from: 'anna', to: 'scene', port: 'image_references' },
      { id: 'l5', from: 'max', to: 'scene', port: 'image_references' },
    ],
    results: [portrait('anna-1', 'anna', 'Anna', 7, 'kept'), portrait('anna-2', 'anna', 'Anna', 23, 'new'), portrait('max-1', 'max', 'Max', 12, 'new')],
  }
}

/** The storage after the prototype was started and nothing was done in it. */
export const prototypeState = (): PrototypeState => ({
  projects: [prototypeExample()],
  projectId: 'example',
  groups: [
    { id: 'images', name: 'Image gens', modelIds: ['gpt_image_2_5', 'z_image', 'nano_banana_pro'], aspectRatio: null },
    { id: 'anime', name: 'Anime image gens', modelIds: [], aspectRatio: '9:16' },
    { id: 'videos', name: 'Video gens', modelIds: ['seedance_2_0', 'kling3_0', 'veo3_1'], aspectRatio: null },
    { id: 'sound', name: 'Music and voice', modelIds: ['sonilo_music', 'seed_audio'], aspectRatio: null },
    { id: '3d', name: '3D', modelIds: ['image_to_3d', 'tripo_3d'], aspectRatio: null },
  ],
  details: {},
})

/** As `localStorage` has it. */
export const stored = (state: unknown): string => JSON.stringify({ state, version: 0 })

/** A Project with something of everything. Generated Results refer to others by id in `madeFrom`. */
export const prototypeFilm = (): PrototypeProject => ({
  id: 'b0000000-0000-4000-8000-000000000001',
  name: 'Harbour',
  nodes: [
    prototypeNode('text-1', 'text', 'Mood', 0, 0, { text: 'Fog over the water' }),
    prototypeNode('image-1', 'image', 'Boat', 340.5, -20, { text: 'An old boat', modelId: 'gpt_image_2_5', settings: { aspect_ratio: '9:16' }, variants: 3 }),
    prototypeNode('video-1', 'video', 'Shot', 700, 10, {
      modelId: 'new_model', settings: { duration: 8, sound: false },
      attached: { start_image: ['boat-1'], end_image: [], image_references: ['photo-1', 'gone'] },
    }),
  ],
  links: [
    { id: 'link-2', from: 'text-1', to: 'video-1', port: 'prompt' },
    { id: 'link-1', from: 'text-1', to: 'image-1', port: 'prompt' },
    { id: 'link-3', from: 'gone', to: 'image-1', port: 'prompt' },
  ],
  results: [
    prototypeResult('boat-1', 'image-1', 'Boat', {
      status: 'kept', seed: 42, prompt: 'Fog over the water\n\nAn old boat', modelName: 'GPT Image 2.5', credits: 1, createdAt: 1_798_000_000_000,
      madeFrom: '["gpt_image_2_5",{"prompt":"An old boat","aspect_ratio":"9:16","image_references":["photo-1"]}]',
    }),
    prototypeResult('boat-2', 'image-1', 'Boat', { status: 'trashed', credits: 1 }),
    prototypeResult('photo-1', '', 'photo.jpg', { status: 'kept', origin: 'file' }),
    prototypeResult('old-1', 'deleted-node', 'Lighthouse', { status: 'kept' }),
    prototypeResult('model-1', 'deleted-node', 'Anchor', { kind: '3d', src: null, seed: 9 }),
  ],
})
