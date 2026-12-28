import type { AnswerPart } from './chat'

/** What an Agent did in the chat, as a short line for the user. It is told by the names and answers of our own tools. */
export type DonePart = Extract<AnswerPart, { kind: 'action' }>

/** What the user reads for tools that are no Actions, and for those whose name says too little. All others read well as they are. */
const WORDS: Record<string, string> = {
  list_projects: 'Look at your projects', read_board: 'Look at the board', read_node: 'Read a node', search_models: 'Look for models',
  read_model: 'Read what a model takes', read_model_groups: 'Look at your model groups', search_voices: 'Look for voices',
  read_price: 'Ask for the price', read_result_price: 'Ask for the price', read_activity: 'Look at what was done', look_at_result: 'Look at a result',
  wait_for_run: 'Wait for results', wait_for_approval: 'Wait for your approval', do_together: 'Make several changes',
}
/** What the user has decided. Nothing as long as they have not. */
const DECIDED: Record<string, string> = {
  done: 'you approved it', declined: 'you declined it', refused: 'you approved it, but it could not be done',
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** How it reads, with the names of the Nodes it was about unless the words have them. */
export function wordsOf({ name, did }: Pick<DonePart, 'name' | 'did'>, names: string[] = []): string {
  if (did) return capital(did)
  const words = WORDS[name] ?? capital(name.replaceAll('_', ' '))
  const more = names.length - MOST_NAMED
  return names.length ? `${words}: ${names.slice(0, MOST_NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}` : words
}
const MOST_NAMED = 3

/** Fields in which our tools name things. */
const NAMES_THINGS = /^(id|ids|from|to|changedNodes)$|Ids?$/
/** Enough to lead to what was made. */
const MOST_IDS = 100

/** The ids something names, in its order. Which of them are Nodes is for whoever knows the Board to say. */
export function idsIn(value: unknown): string[] {
  const found = new Set<string>()
  const look = (inside: unknown, isId: boolean): void => {
    if (found.size >= MOST_IDS) return
    if (typeof inside === 'string') return void (isId && found.add(inside))
    if (Array.isArray(inside)) return inside.forEach((each) => look(each, isId))
    if (inside && typeof inside === 'object') for (const [name, each] of Object.entries(inside)) look(each, NAMES_THINGS.test(name))
  }
  look(value, false)
  return [...found]
}

/** The Nodes that these ids are about, each once: a Node itself, that of a Result or a Run, and both of a Link. */
export function nodesOf<Node extends { id: string }>(ids: string[], { nodes, links, results, runs }: {
  nodes: Node[]; links: { id: string; from: string; to: string }[]; results: { id: string; nodeId: string }[]; runs: { id: string; nodeId: string }[]
}): Node[] {
  const about = ids.flatMap((id) => {
    const link = links.find((each) => each.id === id)
    return link ? [link.from, link.to] : ([...results, ...runs].find((each) => each.id === id)?.nodeId ?? id)
  })
  return [...new Set(about)].flatMap((id) => nodes.find((node) => node.id === id) ?? [])
}

const objectIn = (text: string | null): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(text ?? '')
    return value && typeof value === 'object' ? value as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** What became of it, by the answer of our tool. A program may shorten a long one, and then nothing more is known than that it answered. */
export function outcomeOf(tool: string, answer: string | null, failed: boolean): Pick<DonePart, 'state' | 'did' | 'made' | 'withinBudget'> {
  if (failed) return { state: 'failed' }
  const { done, state, step, result, results, changedNodes, withinBudget } = objectIn(answer)
  if (done === false) return { state: 'asked' }
  const decided = tool === 'wait_for_approval'
  const onBudget = withinBudget === true
  const summary = !decided ? (step as { summary?: unknown } | undefined)?.summary : onBudget ? 'the budget allowed it meanwhile' : DECIDED[String(state)]
  const made = done === true || state === 'done' ? idsIn({ result, results, changedNodes }) : []
  return { state: 'done', ...(typeof summary === 'string' && { did: summary }), ...(made.length > 0 && { made }), ...(onBudget && !decided && { withinBudget: true }) }
}
