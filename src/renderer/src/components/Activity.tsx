import { Undo2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Actor, PartEntry, ShownEntry } from '../../../shared/changes'
import { useProject } from '../copy'
import { followActivity, type ActivityList } from '../followActivity'
import { dayOf, timeOf, timeOfDay } from '../time'
import { useView } from '../view'
import { showNodes } from '../watching'
import { Panel } from './Panel'

/** Everything done in the open Project or, apart from it, to the Model groups, which belong to no Project. */
export function Activity() {
  const project = useProject()
  const [ofGroups, setOfGroups] = useState(false)
  const onBoard = useMemo(() => new Set(project.nodes.map(({ id }) => id)), [project.nodes])
  return (
    <Panel title="Activity">
      <div className="tabs" role="group" aria-label="Activity of">
        <button aria-pressed={!ofGroups} onClick={() => setOfGroups(false)}>This project</button>
        <button aria-pressed={ofGroups} onClick={() => setOfGroups(true)}>Model groups</button>
      </div>
      <Entries key={ofGroups ? '' : project.id} projectId={ofGroups ? null : project.id} onBoard={onBoard} />
    </Panel>
  )
}

function Entries({ projectId, onBoard }: { projectId: string | null; onBoard: ReadonlySet<string> }) {
  const [list, setList] = useState<ActivityList | null>(null)
  const more = useRef(() => {})
  useEffect(() => {
    const following = followActivity(window.higgsflow, projectId, setList)
    more.current = following.more
    return following.stop
  }, [projectId])
  if (!list) return null
  const days = Map.groupBy(list.entries, ({ at }) => dayOf(at))
  return (
    <>
      {list.failed && <p className="hint note" role="alert">The newest changes could not be read. HiggsFlow tries again with the next one.</p>}
      {!list.entries.length && !list.failed && <p className="hint">Nothing yet. What you and your agents do appears here.</p>}
      {[...days].map(([day, entries]) => (
        <section key={day} className="entries" aria-label={day}>
          <div className="label">{day}</div>
          <ol>{entries.map((entry) => <li key={entry.id}><Entry entry={entry} nodes={entry.nodeIds.filter((id) => onBoard.has(id))} /></li>)}</ol>
        </section>
      ))}
      {!list.isAll && list.entries.length > 0 && <button className="secondary" onClick={() => more.current()}>Show older</button>}
    </>
  )
}

/** What was done, as a line of its own. */
export const lineOf = ({ summary }: Pick<PartEntry, 'summary'>): string => summary.charAt(0).toUpperCase() + summary.slice(1)

const nameOf = (actor: Actor) => (actor.kind === 'agent' ? actor.name : 'You')

/** Who undid it last and, if it is there again, who redid it. The turns before that made no difference. */
function turned({ turns }: ShownEntry): string | null {
  const undone = turns.findLast(({ what }) => what === 'undone')
  const last = turns.at(-1)
  if (!undone || !last) return null
  const by = (actor: Actor) => (actor.kind === 'agent' ? actor.name : 'you')
  return last === undone
    ? `Undone by ${by(undone.actor)} ${timeOf(undone.at)}`
    : `Undone by ${by(undone.actor)}, redone by ${by(last.actor)} ${timeOf(last.at)}`
}

/** Leads to its `nodes`, if one is still on the Board. It can be undone although others came later. */
function Entry({ entry, nodes }: { entry: ShownEntry; nodes: string[] }) {
  const turn = turned(entry)
  const content = (
    <>
      <span className="what">{lineOf(entry)}</span>
      <small><span className="who">{nameOf(entry.actor)}</span> · {timeOfDay(entry.at)}</small>
      {turn && <small>{turn}</small>}
    </>
  )
  const className = `entry ${entry.state === 'done' ? '' : 'undone'}`
  return (
    <>
      {nodes.length
        ? <button className={className} title="Show on the board" onClick={() => showNodes(nodes)}>{content}</button>
        : <div className={className}>{content}</div>}
      {entry.undoable && (
        <button className="icon" title={`Undo “${lineOf(entry)}”…`} onClick={() => useView.setState({ dialog: { type: 'undo', entry } })}><Undo2 /></button>
      )}
    </>
  )
}
