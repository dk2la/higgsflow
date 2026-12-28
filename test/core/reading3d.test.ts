import { Points, type Object3D } from 'three'
import { expect, it } from 'vitest'
import { NotReadable, readModel } from '../../src/renderer/src/read3d'
import type { Format3d } from '../../src/shared/media'

/** How the window reads 3D models that somebody may have made to do harm. What it shows of good ones is in the walks. */
const read = (format: Format3d, text: string) => readModel({ format, url: `data:,${encodeURIComponent(text)}`, partUrl: () => null })

it('makes no room for points that a small file only claims to have', async () => {
  const scene = (...counts: unknown[]) => read('gltf', JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: counts.map((_, index) => ({ mode: 0, attributes: { POSITION: index } })) }],
    accessors: counts.map((count) => ({ componentType: 5126, count, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] })),
  }))
  await expect(scene(3_000_000)).rejects.toThrow(NotReadable)
  await expect(scene('3000000')).rejects.toThrow(NotReadable)
  await expect(scene(...Array<number>(4).fill(600_000))).rejects.toThrow(NotReadable)
  // The format allows it, and a few are fine.
  const { model } = await scene(1000)
  const shown: Object3D[] = []
  model.traverse((part) => { if (part instanceof Points) shown.push(part) })
  expect(shown).toHaveLength(1)
})

it('is not held up by an OBJ of empty lines', async () => {
  // Looking at each of them again from every other one would take minutes.
  const { model } = await read('obj', `v 0 0 0\nv 1 0 0\nv 0 1 0\n${'\n'.repeat(200_000)}mtllib ${' '.repeat(200_000)}\nf 1 2 3\n`)
  expect(model.children).toHaveLength(1)
})
