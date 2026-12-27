import { ChevronDown } from 'lucide-react'
import type { BoardNode, ModelGroup, ModelSummary } from '../../../shared/types'
import { chooseModel } from '../actions/nodes'
import { useModel, useModelGroups, useModels } from '../copy'
import { useView } from '../view'
import { SearchList, type Item } from './SearchList'
import { useDismiss } from './useDismiss'

/** The user's groups first, then every Model of the Node's kind. */
export function ModelPicker({ node }: { node: BoardNode }) {
  const open = useView((state) => state.choosingModel === node.id)
  const allModels = useModels()
  const groups = useModelGroups()
  const detail = useModel(node.modelId)
  const show = (shown: boolean) => useView.setState({ choosingModel: shown ? node.id : null })
  const root = useDismiss<HTMLDivElement>(open, () => show(false))
  const models = allModels.filter((model) => model.kind === node.kind)

  const item = (model: ModelSummary, group?: ModelGroup): Item => ({
    id: model.id,
    text: `${model.name} ${model.id}`,
    chosen: model.id === node.modelId,
    pick: () => { void chooseModel(node.id, model.id, group); show(false) },
    content: (
      <span className="grow">
        {model.name}
        {models.some((other) => other !== model && other.name === model.name) && <small>{model.id}</small>}
      </span>
    ),
  })
  const sections = [
    ...groups
      .map((group) => ({
        title: group.name,
        browseOnly: true,
        items: models.filter((model) => group.modelIds.includes(model.id)).map((model) => item(model, group)),
      })),
    { title: 'All models', items: models.map((model) => item(model)) },
  ]
  return (
    <div className="anchor nodrag nowheel" ref={root}>
      <button className="field picker" aria-expanded={open} title="Choose model (M)" onClick={() => show(!open)}>
        {detail?.name ?? models.find((model) => model.id === node.modelId)?.name ?? 'Choose a model'}
        <ChevronDown />
      </button>
      {open && (
        <div className="popover floating">
          <SearchList label={`Search ${models.length} models`} sections={sections} empty="No models of this kind" />
        </div>
      )}
    </div>
  )
}
