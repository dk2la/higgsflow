import { putInto, recordedBy, type AgentStandIn, type Line, type Step } from './agents'
export type { Step }

/** What the real Claude Code printed, with everything about the account and the Mac replaced: `answer`, `action`, `signed-out`. */
export const recorded = (name: string): Line[] => recordedBy('claude', name)

/** A piece of text as it is written, which the real one sends in the same form. */
export const writes = (text: string): Line => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
/** What it writes next stands apart. */
const newText: Line = { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } }

/** A recording taken apart, for a test that wants something to happen in between: the first line, and what stands at the end. */
export const [BEGINS, ENDS] = [recorded('answer')[0]!, recorded('answer').at(-1)!]

/** How it fails: a line with the reason, and an ending that says "success" all the same. */
export const failsWith = (error: string, words: string): Step[] => [
  { type: 'assistant', error, message: { content: [{ type: 'text', text: words }] } },
  { ...ENDS, is_error: true, result: words },
  { exit: 1 },
]
export const limits = (status: string, resetsAt?: number): Line => ({ type: 'rate_limit_event', rate_limit_info: { status, resetsAt, rateLimitType: 'five_hour' } })

export const claudeStandIn = (folder: string) => putInto(folder, 'claude')

export const claudeCode: AgentStandIn = {
  id: 'claude',
  name: 'Claude Code',
  session: String(BEGINS.session_id),
  begins: (session) => ({ ...BEGINS, ...(session && { session_id: session }) }),
  says: (text) => [newText, writes(text)],
  begun: (id, tool, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: `mcp__higgsflow__${tool}`, input }] } }),
  refused: (id, words) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: words }] } }),
  ends: ENDS,
  answer: recorded('answer'),
  fails: (words) => failsWith('server_error', words),
  notSignedIn: {
    steps: [...recorded('signed-out'), { exit: 1 }],
    problem: 'Claude Code is not signed in. Open Terminal, enter “claude auth login” and sign in there. Then send your message again.',
  },
  limit: (until) => ({
    steps: [BEGINS, limits('rejected', until.getTime() / 1000), ...failsWith('rate_limit', "You've hit your session limit · resets 3pm (Europe/Berlin)")],
    problem: 'Your Claude plan has reached its limit. You can send your message again when it ends.',
  }),
  unknown: [
    { type: 'from_the_future', text: 'x' }, { type: 'assistant' },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'future_delta', text: 7 } } }, { type: 'user', message: { content: 'x' } },
  ],
  forgets: ['with the result', 'as an error'],
  in: claudeStandIn,
}
