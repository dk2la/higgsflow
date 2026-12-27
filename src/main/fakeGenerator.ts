import { setTimeout as wait } from 'node:timers/promises'
import type { Generator } from '../core'
import { FAKE_CUBE, fakeCredits, fakeDelay, fakePicture } from '../shared/fake'

/** Stands in for Higgsfield until step 3: it takes a moment, spends nothing and makes placeholders. */
export const fakeGenerator: Generator = {
  credits: fakeCredits,
  async make({ model: { kind }, settings, name }) {
    await wait(fakeDelay(kind))
    const seed = Math.floor(Math.random() * 10_000)
    return { seed, src: kind === '3d' ? FAKE_CUBE : fakePicture(kind, seed, name, String(settings.aspect_ratio ?? '16:9')) }
  },
}
