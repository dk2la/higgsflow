import { isLinkedParam, takesAssets } from '../shared/ports'

/** What was sent to a Model, by parameter. The Results among it are named by their ids. */
type Sent = Record<string, unknown>

/** Texts can look like an id, so nothing is replaced in them. */
const holdsResults = (param: string) => isLinkedParam(param) && param !== 'prompt' && param !== 'dialogue'

/** The ids of the Results whose files a Model needs, once each. */
export const resultsIn = (sent: Sent): string[] => [...new Set(Object.entries(sent).flatMap(([name, value]) =>
  takesAssets(name) ? [value].flat().filter((id): id is string => typeof id === 'string' && id !== '') : []))]

/** The same values with other ids for Results. `idOf` gives back what is not the id of one. */
export function withResultIds(sent: Sent, idOf: (id: string) => string): Sent {
  const renamed = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(renamed) : typeof value === 'string' ? idOf(value) : value
  return Object.fromEntries(Object.entries(sent).map(([name, value]) => [name, holdsResults(name) ? renamed(value) : value]))
}

/** The same for `madeFrom`, which has to be `[modelId, values]` as text. Also gives what is in it. */
export function madeFromWithResultIds(madeFrom: string, idOf: (id: string) => string): { madeFrom: string; modelId: string; settings: Sent } {
  const [modelId, sent] = JSON.parse(madeFrom) as [string, Sent]
  const settings = withResultIds(sent, idOf)
  // It is compared as text to tell whether a Node is Outdated, so the order has to stay.
  return { madeFrom: JSON.stringify([modelId, settings]), modelId, settings }
}
