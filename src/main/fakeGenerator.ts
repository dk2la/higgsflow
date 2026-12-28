import { setTimeout as wait } from 'node:timers/promises'
import type { Generator } from '../core'
import { FAKE_CUBE, fakeCredits, fakeDelay, fakePicture } from '../shared/fake'

/** Stands in for Higgsfield until step 3: it takes every Job and a moment for each, spends nothing and makes placeholders. */
export const fakeGenerator: Generator = {
  practice: true,
  price: async ({ model: { kind }, settings }) => ({ credits: fakeCredits(kind, settings) }),
  send: async () => ({ id: `practice-${crypto.randomUUID()}` }),
  async follow(_id, { model: { kind }, settings, name }) {
    await wait(fakeDelay(kind))
    const seed = Math.floor(Math.random() * 10_000)
    return { seed, src: kind === '3d' ? FAKE_CUBE : fakePicture(kind, seed, name, String(settings.aspect_ratio ?? '16:9')) }
  },
}
