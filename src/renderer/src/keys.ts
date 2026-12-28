type Press = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

const MAC = navigator.platform.startsWith('Mac')
const SYMBOLS: Record<string, string> = {
  mod: MAC ? '⌘' : 'Ctrl', shift: '⇧', enter: '↵', backspace: '⌫', escape: 'Esc', space: 'Space', home: 'Home', end: 'End',
  arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓',
}
const PLACES: Record<string, string> = { Comma: ',', Period: '.' }

/**
 * Names a key press the way shortcuts are written: `t`, `shift+t`, `mod+enter`, `?`.
 * Letters, the comma and the full stop are read from the key's place when the layout is not Latin, so T works on a Russian layout too.
 */
export function pressed(event: Press, mac = MAC): string {
  if (event.altKey || (mac ? event.ctrlKey : event.metaKey)) return ''
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1] ?? PLACES[event.code]
  const latin = /^[ -~]$/.test(event.key) || event.key.length > 1
  const key = event.key === ' ' ? 'space' : (latin ? event.key : (letter ?? event.key)).toLowerCase()
  const mod = (mac ? event.metaKey : event.ctrlKey) ? 'mod+' : ''
  // Shift is already part of a character such as "?".
  const shift = event.shiftKey && (key.length > 1 || /[a-z]/.test(key)) ? 'shift+' : ''
  return mod + shift + key
}

/** The keycaps of a shortcut: `g a` is two presses, `mod+k` one. */
export const keycaps = (keys: string): string[] =>
  keys.split(' ').map((press) => press === '+' ? press : press.replace('mod+shift+', 'shift+mod+').split('+').map((key) => SYMBOLS[key] ?? key.toUpperCase()).join(''))
