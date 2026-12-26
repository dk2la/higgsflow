import { useReactFlow } from '@xyflow/react'
import { Plus, SquarePlus, Trash2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { ModelGroup } from '../../../shared/types'
import { addGroup, assetToBoard, removeGroup, updateGroup, useProject, useStore } from '../store'
import { KindIcon } from './kinds'
import { ResultCard } from './ResultCard'

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <aside className="panel" aria-label={title}>
      <header>
        {title}
        <span>
          {action}
          <button className="icon" title="Close" onClick={() => useStore.setState({ panel: null })}><X /></button>
        </span>
      </header>
      <div className="scroll">{children}</div>
    </aside>
  )
}

function Results({ title, status, hint }: { title: string; status: 'kept' | 'trashed'; hint: string }) {
  const results = useProject().results.filter((result) => result.status === status)
  const flow = useReactFlow()
  const toBoard = () => flow.screenToFlowPosition({ x: innerWidth / 2 - 120, y: innerHeight / 3 })
  return (
    <Panel title={title}>
      {!results.length && <p className="hint">{hint}</p>}
      <div className="results">
        {results.toReversed().map((result) => (
          <ResultCard key={result.id} result={result}>
            {status === 'kept' && (
              <button className="icon" title="Add to the board" onClick={() => assetToBoard(result, toBoard())}><SquarePlus /></button>
            )}
          </ResultCard>
        ))}
      </div>
    </Panel>
  )
}

function Group({ group }: { group: ModelGroup }) {
  const models = useStore((state) => state.models)
  const [search, setSearch] = useState('')
  const words = search.trim().toLowerCase()
  const found = words
    ? models.filter((model) => !group.modelIds.includes(model.id) && `${model.name} ${model.id}`.toLowerCase().includes(words)).slice(0, 8)
    : []
  return (
    <section className="group">
      <div className="line">
        <input className="bare" aria-label="Group name" value={group.name} onChange={(event) => updateGroup(group.id, { name: event.target.value })} />
        <button className="icon" title="Delete group" onClick={() => removeGroup(group.id)}><Trash2 /></button>
      </div>
      {group.modelIds.flatMap((id) => {
        const model = models.find((each) => each.id === id)
        return model ? (
          <div key={id} className="model-line">
            <KindIcon kind={model.kind} />
            <span className="grow">{model.name}</span>
            <button className="icon" title={`Remove ${model.name}`} onClick={() => updateGroup(group.id, { modelIds: group.modelIds.filter((other) => other !== id) })}><X /></button>
          </div>
        ) : []
      })}
      <input className="field" placeholder="Add a model…" value={search} onChange={(event) => setSearch(event.target.value)} />
      {found.map((model) => (
        <button key={model.id} className="row" onClick={() => { updateGroup(group.id, { modelIds: [...group.modelIds, model.id] }); setSearch('') }}>
          <KindIcon kind={model.kind} /><span className="grow">{model.name}</span><Plus />
        </button>
      ))}
      <label className="model-line">
        <span className="grow">Preferred format</span>
        <select className="field" style={{ width: 90 }} value={group.aspectRatio ?? ''} onChange={(event) => updateGroup(group.id, { aspectRatio: event.target.value || null })}>
          <option value="">Any</option>
          {['16:9', '9:16', '1:1', '4:3', '3:4'].map((ratio) => <option key={ratio}>{ratio}</option>)}
        </select>
      </label>
    </section>
  )
}

export function OpenPanel() {
  const panel = useStore((state) => state.panel)
  const groups = useStore((state) => state.groups)
  if (panel === 'assets') return <Results title="Assets" status="kept" hint="Results you keep appear here, ready to reuse." />
  if (panel === 'trash') return <Results title="Trash" status="trashed" hint="Nothing here. Results you reject can be restored from here." />
  if (panel === 'models') {
    return (
      <Panel title="Model groups" action={<button className="icon" title="New group" onClick={addGroup}><Plus /></button>}>
        {groups.map((group) => <Group key={group.id} group={group} />)}
      </Panel>
    )
  }
  return null
}
