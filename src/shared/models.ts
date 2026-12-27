import type { Rows } from './changes'
import type { MediaKind, Model, ModelGroup, ModelSummary } from './types'

/** The Model with its description, or `null` while that was never read. */
export const describedModel = (row: Rows['models'] | null | undefined): Model | null =>
  row?.params ? { id: row.id, name: row.name, kind: row.kind, params: row.params, rules: row.rules ?? [] } : null

/** The Model a new Node starts with: the first of its kind in the user's groups, else the first there is. */
export function favouriteModel(kind: MediaKind, listed: ModelSummary[], groups: ModelGroup[]): string | null {
  const fitting = listed.filter((model) => model.kind === kind).map((model) => model.id)
  return groups.flatMap((group) => group.modelIds).find((id) => fitting.includes(id)) ?? fitting[0] ?? null
}
