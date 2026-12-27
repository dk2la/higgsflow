import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { AskedAction } from '../../core/actions'
import { send } from './core'
import { holdUnsaved } from './unsaved'

const PAUSE_MS = 500

interface Typing {
  /** The text as it is saved. */
  value: string
  /** The Action that saves what was typed. */
  save: (text: string) => AskedAction
  /** The Node that shows why it could not be saved. */
  at?: string
  /** Text to hold back during a pause, because the user is probably not done. It is still sent on leaving the field. */
  isUnfinished?: (text: string) => boolean
  /**
   * For text that can be wrong: the field goes back to what is saved when it is refused. Otherwise a refusal means that
   * saving failed, and the text stays in the field and is tried again.
   */
  canBeWrong?: boolean
}

/**
 * For an `input` or `textarea`. What is typed stays in the field, and is saved after a short pause, on leaving the field,
 * before the next Action and before the window closes. Until the user leaves, changes from elsewhere do not touch it.
 */
export function useTyping({ value, save, at, isUnfinished, canBeWrong }: Typing) {
  const [draft, setDraft] = useState<string | null>(null)
  const unsaved = useRef<string | null>(null)
  const sending = useRef<Promise<boolean>>(Promise.resolve(true))

  /** Sends at once what was not sent yet. False if saving failed. */
  const saveDraft = (): Promise<boolean> => {
    const text = unsaved.current
    if (text === null) return sending.current
    unsaved.current = null
    sending.current = send([save(text)], at).then((saved) => {
      if (saved || canBeWrong) return true
      unsaved.current ??= text
      return false
    })
    return sending.current
  }
  const latest = useRef(saveDraft)
  useEffect(() => { latest.current = saveDraft })

  useEffect(() => {
    if (draft === null || isUnfinished?.(draft)) return
    const timer = setTimeout(() => void latest.current(), PAUSE_MS)
    return () => clearTimeout(timer)
    // Only typing starts a new pause, so nothing else is listed.
  }, [draft])
  useEffect(() => {
    const release = holdUnsaved(() => latest.current())
    // The field can disappear without losing the focus first, for example when a panel closes.
    return () => { release(); void latest.current() }
  }, [])

  return {
    value: draft ?? value,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      unsaved.current = event.target.value
      setDraft(event.target.value)
    },
    onBlur: async () => {
      const left = draft
      if (await saveDraft()) setDraft((now) => (now === left ? null : now))
    },
  }
}
