import { useReactFlow } from '@xyflow/react'
import { useEffect } from 'react'
import { commands } from './commands'
import { pressed } from './keys'
import { useView } from './view'

/** How long after G the second key still counts. */
const SECOND_KEY_MS = 1200

/** Runs commands from the keyboard, except while something is open on top of the Board. */
export function useShortcuts(): void {
  const flow = useReactFlow()
  useEffect(() => {
    let first = { key: '', at: 0 }
    const onKey = (event: KeyboardEvent) => {
      const { dialog, firstStart, viewing } = useView.getState()
      if (event.defaultPrevented || event.repeat || event.isComposing || dialog || firstStart || viewing) return
      const target = event.target as HTMLElement
      const typing = target.matches('input, textarea, select')
      const choosing = target.matches('select')
      const key = pressed(event)
      if (key === 'escape' && typing) return target.blur()
      if (key === 'enter' && target.matches('button, a')) return // presses it
      const sequence = performance.now() - first.at < SECOND_KEY_MS ? `${first.key} ${key}` : ''
      if (key !== 'shift') first = { key: '', at: 0 }
      const all = commands(flow).filter((command) => !command.elsewhere && (!typing || command.whileTyping || (choosing && command.whileChoosing)))
      const command = all.find(({ keys }) => keys === sequence) ?? all.find(({ keys }) => keys === key)
      if (command) {
        event.preventDefault()
        command.run?.()
      } else if (!typing && all.some(({ keys }) => keys?.startsWith(`${key} `))) first = { key, at: performance.now() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [flow])
}
