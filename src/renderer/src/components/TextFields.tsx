import { type Param } from '../../../shared/types'
import type { BoardNode, ModelGroup } from '../../../shared/types'
import { useTyping } from '../useTyping'

/** The fields the user types in. Each saves with its own Action; `useTyping` says when. */

export function ProjectName({ id, name }: { id: string; name: string }) {
  const typing = useTyping({ value: name, save: (text) => ({ action: 'rename_project', input: { id, name: text } }) })
  return <input className="bare title" aria-label="Project name" {...typing} />
}

export function NodeName({ node: { id, name } }: { node: BoardNode }) {
  const typing = useTyping({ value: name, at: id, save: (text) => ({ action: 'rename_node', input: { id, name: text } }) })
  return <input className="bare nodrag" aria-label="Node name" {...typing} />
}

export function NodeText({ node: { id, kind, text }, placeholder }: { node: BoardNode; placeholder: string }) {
  const typing = useTyping({ value: text, at: id, save: (typed) => ({ action: 'write_text', input: { id, text: typed } }) })
  return <textarea className="field nodrag nowheel" aria-label={kind === 'text' ? 'Text' : 'Prompt'} placeholder={placeholder} {...typing} />
}

/** A setting without a list of values. */
export function TypedSetting({ node: { id }, param, value }: { node: BoardNode; param: Param; value: unknown }) {
  const numeric = /^(integer|number)/.test(param.type)
  const typing = useTyping({
    value: String(value ?? ''), at: id, canBeWrong: true,
    // An emptied number goes back to the Model's default.
    save: (text) => ({ action: 'change_setting', input: { id, name: param.name, value: numeric ? (text === '' ? null : Number(text)) : text } }),
  })
  return <input className="field" type={numeric ? 'number' : 'text'} {...typing} />
}

export function GroupName({ group: { id, name } }: { group: ModelGroup }) {
  const typing = useTyping({
    value: name, canBeWrong: true,
    save: (text) => ({ action: 'change_model_group', input: { id, name: text.trim() } }),
    // It would be refused while the user is probably about to type a new one.
    isUnfinished: (text) => !text.trim(),
  })
  return <input className="bare" aria-label="Group name" {...typing} />
}
