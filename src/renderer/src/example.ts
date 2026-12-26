import type { BoardNode, Project, Result } from '../../shared/types'
import { fakePicture } from '../../shared/fake'

/** The board shown on first start: two characters, a scenario and a scene made from them. */
export function exampleProject(): Project {
  const node = (id: string, kind: BoardNode['kind'], name: string, x: number, y: number, more: Partial<BoardNode>): BoardNode => ({
    id, kind, name, x, y, text: '', modelId: null, settings: {}, variants: 1, ...more,
  })
  const portrait = (id: string, nodeId: string, name: string, seed: number, status: Result['status']): Result => ({
    id, nodeId, kind: 'image', status, origin: 'file', name, seed, src: fakePicture('image', seed, name, '1:1'),
    prompt: '', modelName: 'GPT Image 2.5', credits: 0, madeFrom: null, createdAt: 0,
  })
  return {
    id: 'example',
    name: 'Example: rainy city',
    nodes: [
      node('characters', 'text', 'Characters', 0, 0, { text: 'Realistic, soft evening light, same film look for everyone.' }),
      node('anna', 'image', 'Anna', 340, -260, { modelId: 'gpt_image_2_5', text: 'Anna, 28, short dark hair, red raincoat.', variants: 2 }),
      node('max', 'image', 'Max', 340, 400, { modelId: 'gpt_image_2_5', text: 'Max, 35, beard, grey hoodie, headphones.' }),
      node('scenario', 'text', 'Scenario', 0, 420, { text: 'Anna runs for the last tram in the rain. Max holds the door open for her.' }),
      node('scene', 'video', 'Scene 1', 720, 130, { modelId: 'seedance_2_0', text: 'Slow camera push along the platform.' }),
    ],
    links: [
      { id: 'l1', from: 'characters', to: 'anna', port: 'prompt' },
      { id: 'l2', from: 'characters', to: 'max', port: 'prompt' },
      { id: 'l3', from: 'scenario', to: 'scene', port: 'prompt' },
      { id: 'l4', from: 'anna', to: 'scene', port: 'image_references' },
      { id: 'l5', from: 'max', to: 'scene', port: 'image_references' },
    ],
    results: [
      portrait('anna-1', 'anna', 'Anna', 7, 'kept'),
      portrait('anna-2', 'anna', 'Anna', 23, 'new'),
      portrait('max-1', 'max', 'Max', 12, 'new'),
    ],
  }
}
