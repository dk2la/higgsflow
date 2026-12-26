import { useEffect, useRef, useState } from 'react'
import type { ModelGroup } from '../../../shared/types'
import { changeGroup } from '../core'

const PAUSE = 500

/** What is typed stays here until a short pause or leaving the field, so that a name is not saved letter by letter. */
export function GroupName({ group }: { group: ModelGroup }) {
  const [draft, setDraft] = useState<string | null>(null)
  const unsaved = useRef<string | null>(null)

  const save = () => {
    const name = unsaved.current
    unsaved.current = null
    return name === null ? undefined : changeGroup(group.id, () => ({ name: name.trim() }))
  }
  const latest = useRef(save)
  useEffect(() => { latest.current = save })

  useEffect(() => {
    // An empty name is refused, so wait: the user is probably about to type a new one.
    if (!draft?.trim()) return
    const timer = setTimeout(() => void latest.current(), PAUSE)
    return () => clearTimeout(timer)
  }, [draft])
  // The panel can close without the field losing the focus first.
  useEffect(() => () => void latest.current(), [])

  const leave = async () => {
    const left = draft
    await save()
    setDraft((now) => (now === left ? null : now))
  }
  return (
    <input
      className="bare" aria-label="Group name" value={draft ?? group.name}
      onChange={(event) => { unsaved.current = event.target.value; setDraft(event.target.value) }}
      onBlur={() => void leave()}
    />
  )
}
