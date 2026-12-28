import { putInto, recordedBy, type AgentStandIn, type Line, type Step } from './agents'

/**
 * Nobody has recorded the real Codex yet. These lines follow the source of version 0.180.0: `exec_events.rs` and
 * `event_processor_with_jsonl_output.rs` in codex-rs/exec/src for their form, and codex-rs/protocol/src/error.rs for the words.
 */
const answer = recordedBy('codex', 'answer')
const [BEGINS, ENDS] = [answer[0]!, answer.at(-1)!]

let items = 0
/** Something it did, by its kind. */
export const item = (type: string, rest: object = {}): Line => ({ type: 'item.completed', item: { id: `item_${++items}`, type, ...rest } })
const ofTool = (id: string, rest: object) => ({ id, type: 'mcp_tool_call', server: 'higgsflow', result: null, error: null, ...rest })

/** How it fails: it tells of the error, and then that this was the end. */
const failsWith = (message: string): Step[] => [{ type: 'error', message }, { type: 'turn.failed', error: { message } }, { exit: 1 }]
export const codexStandIn = (folder: string) => putInto(folder, 'codex')

export const codex: AgentStandIn = {
  id: 'codex',
  name: 'Codex',
  session: String(BEGINS.thread_id),
  begins: (session) => ({ ...BEGINS, ...(session && { thread_id: session }) }),
  says: (text) => [item('agent_message', { text })],
  begun: (id, tool, input) => ({ type: 'item.started', item: ofTool(id, { tool, arguments: input, status: 'in_progress' }) }),
  refused: (id, words) => ({ type: 'item.completed', item: ofTool(id, { tool: 'rename_node', arguments: {}, status: 'failed', error: { message: words } }) }),
  ends: ENDS,
  answer,
  fails: failsWith,
  notSignedIn: {
    steps: [{ error: 'Error: Not logged in. Run `codex login` or set CODEX_API_KEY.\n' }, { exit: 1 }],
    problem: 'Codex is not signed in. Open Terminal, enter “codex login” and sign in there. Then send your message again.',
  },
  limit: (until) => ({
    steps: [BEGINS, ...failsWith(`You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at ${inItsWords(until)}.`)],
    problem: 'Your ChatGPT plan has reached its limit. You can send your message again when it ends.',
  }),
  unknown: [
    { type: 'turn.started' }, { type: 'from_the_future', text: 'x' }, { type: 'item.completed' }, { type: 'item.updated', item: { id: 'item_x', type: 'todo_list', items: [] } },
    item('reasoning', { text: '**Thinking**' }), item('error', { message: 'This model is getting old', severity: 'warning' }),
    { type: 'error', message: 'Reconnecting... 1/5' },
  ],
  forgets: ['as an error'],
  in: codexStandIn,
}

/** By the clock of the Mac, and with the day if it is not today: "3:05 PM" or "Dec 29th, 2026 3:05 PM". */
export function inItsWords(until: Date): string {
  const time = until.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/, ' ')
  if (until.toDateString() === new Date().toDateString()) return time
  const day = until.getDate()
  const ending = day >= 11 && day <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][day % 10] ?? 'th')
  return `${until.toLocaleDateString('en-US', { month: 'short' })} ${day}${ending}, ${until.getFullYear()} ${time}`
}
