import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Part, PartEntry, PartToUndo, ShownEntry } from '../../../shared/changes'
import { lookAtPart, undoPart } from '../actions/undo'
import { timeOf } from '../time'
import { lineOf } from './Activity'
import { close, Modal } from './Modal'

/** Shows what undoing an entry of the Activity would do, or everything its Agent did from there on, before anything is undone. */
export function UndoPart({ entry }: { entry: ShownEntry }) {
  const [isAll, setIsAll] = useState(false)
  return (
    <Modal label="Undo a part">
      <header>Undo “{lineOf(entry)}”<button className="icon" title="Close" onClick={close}><X /></button></header>
      {entry.actor.kind === 'agent' && (
        <div className="tabs" role="group" aria-label="How much">
          <button aria-pressed={!isAll} onClick={() => setIsAll(false)}>Only this</button>
          <button aria-pressed={isAll} onClick={() => setIsAll(true)}>Everything {entry.actor.name} did from here on</button>
        </div>
      )}
      <WhatWouldHappen key={String(isAll)} part={isAll ? { from: entry.id } : { entries: [entry.id] }} />
    </Modal>
  )
}

function WhatWouldHappen({ part }: { part: Part }) {
  const [toUndo, setToUndo] = useState<PartToUndo | null>(null)
  /** Why nothing was undone, or cannot be. */
  const [problem, setProblem] = useState<string | null>(null)
  const [isUndoing, setIsUndoing] = useState(false)
  useEffect(() => {
    let isOpen = true
    void lookAtPart(part).then((answer) => {
      if (!isOpen) return
      if (answer.ok) setToUndo(answer.part)
      else setProblem(answer.reason)
    })
    return () => { isOpen = false }
    // The same part for as long as this is there.
  }, [])

  async function confirm(seen: string) {
    setIsUndoing(true)
    const outcome = await undoPart(part, seen)
    if (outcome.ok) return close()
    setIsUndoing(false)
    setProblem(outcome.reason)
    setToUndo(outcome.part ?? null)
  }

  const { undone, stays, seen } = toUndo ?? { undone: [], stays: [], seen: '' }
  return (
    <>
      {problem && <p className="hint note" role="alert">{problem}</p>}
      <div className="undo">
        {/* First, because it is what the user has to know before they go on. */}
        <Entries title="Cannot be undone" entries={stays} />
        <Entries title="Will be undone" entries={undone} />
      </div>
      {undone.length > 0 && <p className="hint">Everything else stays as it is, and generated results are never removed. ⌘Z takes this back.</p>}
      <div className="answer">
        <button className="secondary" autoFocus onClick={close}>{(toUndo || problem) && !undone.length ? 'Close' : 'Cancel'}</button>
        {undone.length > 0 && (
          <button className="primary" disabled={isUndoing} onClick={() => void confirm(seen)}>{undone.length === 1 ? 'Undo' : `Undo ${undone.length} changes`}</button>
        )}
      </div>
    </>
  )
}

function Entries({ title, entries }: { title: string; entries: (PartEntry & { why?: string[] })[] }) {
  if (!entries.length) return null
  return (
    <section aria-label={title}>
      <div className="label">{title}</div>
      <ul>
        {entries.map((entry) => (
          <li key={entry.id} className="entry">
            <span className="what">{lineOf(entry)}</span>
            {entry.why?.map((sentence) => <small key={sentence} className="note">{sentence}</small>) ?? <small>Done {timeOf(entry.at)}</small>}
          </li>
        ))}
      </ul>
    </section>
  )
}
