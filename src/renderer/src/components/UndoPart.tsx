import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Part, PartEntry, PartToUndo, ShownEntry } from '../../../shared/changes'
import { lookAtPart, placeOf, undoPart } from '../actions/undo'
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
      <WhatWouldHappen
        key={String(isAll)} part={isAll ? { from: entry.id } : { entries: [entry.id] }} hereId={entry.projectId}
        rest="Everything else stays as it is, and generated results are never removed."
      />
    </Modal>
  )
}

/** Of what is not in the Project `hereId`, it says where. `rest` tells what becomes of everything else. */
export function WhatWouldHappen({ part, hereId, rest }: { part: Part; hereId: string | null; rest: string }) {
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
        <Entries title="Cannot be undone" entries={stays} hereId={hereId} />
        <Entries title="Will be undone" entries={undone} hereId={hereId} />
      </div>
      {undone.length > 0 && <p className="hint">{rest} ⌘Z takes this back.</p>}
      <div className="answer">
        <button className="secondary" autoFocus onClick={close}>{(toUndo || problem) && !undone.length ? 'Close' : 'Cancel'}</button>
        {undone.length > 0 && (
          <button className="primary" disabled={isUndoing} onClick={() => void confirm(seen)}>{undone.length === 1 ? 'Undo' : `Undo ${undone.length} changes`}</button>
        )}
      </div>
    </>
  )
}

function Entries({ title, entries, hereId }: { title: string; entries: (PartEntry & { why?: string[] })[]; hereId: string | null }) {
  if (!entries.length) return null
  return (
    <section aria-label={title}>
      <div className="label">{title}</div>
      <ul>
        {entries.map((entry) => {
          const place = entry.projectId === hereId ? '' : ` in ${placeOf(entry.projectId)}`
          return (
            <li key={entry.id} className="entry">
              <span className="what">{lineOf(entry)}</span>
              {entry.why?.map((sentence) => <small key={sentence} className="note">{sentence}</small>)}
              {(!entry.why || place) && <small>Done {timeOf(entry.at)}{place}</small>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
