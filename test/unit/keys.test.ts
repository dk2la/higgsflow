import { expect, it } from 'vitest'
import { keycaps, pressed } from '../../src/renderer/src/keys'

const press = (key: string, code: string, held: Partial<KeyboardEvent> = {}) =>
  pressed({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...held }, true)

it('names key presses the same on any layout', () => {
  expect(press('t', 'KeyT')).toBe('t')
  expect(press('е', 'KeyT')).toBe('t') // Russian
  expect(press('Е', 'KeyT', { shiftKey: true })).toBe('shift+t')
  expect(press('л', 'KeyK', { metaKey: true })).toBe('mod+k')
  expect(press('z', 'KeyZ', { metaKey: true, shiftKey: true })).toBe('mod+shift+z')
  expect(press('Я', 'KeyZ', { metaKey: true, shiftKey: true })).toBe('mod+shift+z')
  expect(keycaps('mod+shift+z')[0]).toMatch(/^⇧/) // the order of the Mac: ⇧⌘Z
  expect(press('a', 'KeyQ')).toBe('a') // French: the letter, not the place
  expect(press('Enter', 'Enter', { metaKey: true })).toBe('mod+enter')
  expect(press('?', 'Slash', { shiftKey: true })).toBe('?')
  expect(press('?', 'Digit7', { shiftKey: true })).toBe('?') // Russian
  expect([press(',', 'Comma'), press('б', 'Comma'), press('.', 'Period'), press('ю', 'Period')]).toEqual([',', ',', '.', '.'])
  expect([press(' ', 'Space'), press(' ', 'Space', { shiftKey: true })]).toEqual(['space', 'shift+space'])
  expect(keycaps('space').concat(keycaps('arrowup'), keycaps('+'))).toEqual(['Space', '↑', '+'])
})

it('leaves other combinations to the system', () => {
  expect(press('k', 'KeyK', { ctrlKey: true })).toBe('')
  expect(press('†', 'KeyT', { altKey: true })).toBe('')
})
