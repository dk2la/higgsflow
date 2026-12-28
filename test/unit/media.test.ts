import { expect, it } from 'vitest'
import { titleOf } from '../../src/shared/media'

it('takes only the ending of a file from the name of a Result', () => {
  const called = (name: string, origin: 'file' | 'generated' = 'file') => titleOf({ name, origin })
  expect(['portrait.png', 'IMG 1.5.JPEG', 'take.m4v', 'robot.fbx'].map((name) => called(name))).toEqual(['portrait', 'IMG 1.5', 'take', 'robot'])
  // A copy of something generated and a saved frame count as files too, but their names are none.
  expect(['Dr. No', 'Scene 1.5 frame', 'Robot v1.2', '.png', 'Anna'].map((name) => called(name))).toEqual(['Dr. No', 'Scene 1.5 frame', 'Robot v1.2', '.png', 'Anna'])
  expect(called('portrait.png', 'generated')).toBe('portrait.png')
})
