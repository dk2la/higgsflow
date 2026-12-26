import { ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { BoardNode, ModelGroup, ModelSummary } from '../../../shared/types'
import { chooseModel, useStore } from '../store'

/** Shows the user's groups first; the full list appears only when searching. */
export function ModelPicker({ node }: { node: BoardNode }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const allModels = useStore((state) => state.models)
  const groups = useStore((state) => state.groups)
  const detail = useStore((state) => (node.modelId ? state.details[node.modelId] : undefined))
  const models = allModels.filter((model) => model.kind === node.kind)

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Element)) setOpen(false)
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [open])

  const option = (model: ModelSummary, group?: ModelGroup) => (
    <button
      key={`${group?.id}-${model.id}`}
      className={`row ${model.id === node.modelId ? 'active' : ''}`}
      onClick={() => {
        chooseModel(node.id, model.id, group)
        setOpen(false)
      }}
    >
      <span className="grow">{model.name}</span>
    </button>
  )
  const words = search.trim().toLowerCase()
  const found = models.filter((model) => `${model.name} ${model.id}`.toLowerCase().includes(words))
  const grouped = groups
    .map((group) => ({ group, members: models.filter((model) => group.modelIds.includes(model.id)) }))
    .filter(({ members }) => members.length)

  return (
    <div className="anchor nodrag nowheel" ref={root} onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}>
      <button className="field picker" aria-expanded={open} onClick={() => { setOpen(!open); setSearch('') }}>
        {detail?.name ?? models.find((model) => model.id === node.modelId)?.name ?? 'Choose a model'}
        <ChevronDown />
      </button>
      {open && (
        <div className="popover floating">
          <input className="field" autoFocus placeholder={`Search ${models.length} models`} value={search} onChange={(event) => setSearch(event.target.value)} />
          <div className="options">
            {words
              ? found.map((model) => option(model))
              : grouped.map(({ group, members }) => (
                  <div key={group.id}>
                    <div className="label">{group.name}</div>
                    {members.map((model) => option(model, group))}
                  </div>
                ))}
            {words && !found.length && <div className="label">No model called “{search}”</div>}
            {!words && !grouped.length && <div className="label">Search, or add favourites under Model groups</div>}
          </div>
        </div>
      )}
    </div>
  )
}
