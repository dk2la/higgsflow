import { z } from 'zod'
import { noteError } from '../shared/errorNotes'
import { failed, quoted, type AgentEvent, type AgentProgram, type Ending, type Start } from './chatRunner'

/** The version whose options and output were tried. They change often. */
export const TRIED = '2.1.358'

/**
 * They were tried together, so none of them is changed without trying them again. The message is not among them, because
 * other programs can see those.
 */
const OPTIONS = [
  '--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
  // None of its own tools. Without `--restricted` a path after an @ in a message would still send that file to Anthropic.
  '--tools', '', '--restricted',
  // Nothing the user has set up for work in a terminal, such as hooks and servers, and nobody is asked for anything.
  '--setting-sources', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
  '--disable-slash-commands', '--permission-mode', 'dontAsk', '--no-chrome',
]

/** How it names the Actions of HiggsFlow. */
const OUR_TOOLS = /^mcp__higgsflow__/

const INSTRUCTION = `You are the Agent in the chat of HiggsFlow, a desktop app in which the user links texts, images, videos, sounds \
and 3D models on a board and generates them with Higgsfield. You talk with the user in a narrow panel beside that board, so be brief. \
You cannot see or change the board yet, or anything else on the user's Mac. Say so when you are asked to, and offer what words can do, \
such as ideas and prompts. Answer in the language of the user, in Markdown, without HTML and without pictures.`

/** What tells the program that it was started by itself. It is there when HiggsFlow was started from a terminal in which Claude Code runs. */
const ANOTHER_SESSION = /^CLAUDE(CODE|_PID|_EFFORT|_AGENT_SDK_VERSION|_CODE_(CHILD|SESSION|MESSAGING|ENTRYPOINT|EXECPATH|STARTER|TASK)\w*)$/

function environment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own = Object.entries(env).filter(([name]) => !ANOTHER_SESSION.test(name))
  // Notes it made or found elsewhere have nothing to do with the chat.
  return { ...Object.fromEntries(own), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' }
}

/** A slash at the beginning would make it a command of the program, and Claude would never see it. An invisible character prevents that. */
const asMessage = (text: string): string => (text.trimStart().startsWith('/') ? `\u2060${text.trimStart()}` : text)

/** The lines that matter here, as far as they matter. All others are passed over: every version adds some. */
const LINES = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('system'), subtype: z.literal('init'),
    session_id: z.string(), claude_code_version: z.string(), tools: z.array(z.string()), apiKeySource: z.string().default('none'),
  }),
  z.object({
    type: z.literal('stream_event'),
    event: z.discriminatedUnion('type', [
      z.object({ type: z.literal('content_block_start'), content_block: z.object({ type: z.literal('text') }) }),
      z.object({ type: z.literal('content_block_delta'), delta: z.object({ type: z.literal('text_delta'), text: z.string() }) }),
    ]),
  }),
  // Comes for each part of an answer when it is complete.
  z.object({ type: z.literal('assistant'), message: z.object({ content: z.array(z.unknown()) }), error: z.string().optional() }),
  z.object({ type: z.literal('user'), message: z.object({ content: z.array(z.unknown()) }) }),
  z.object({ type: z.literal('result'), is_error: z.boolean(), result: z.string().optional(), errors: z.array(z.string()).catch([]) }),
  z.object({ type: z.literal('rate_limit_event'), rate_limit_info: z.object({ status: z.string(), resetsAt: z.number().optional() }) }),
])
const toolUse = z.object({ type: z.literal('tool_use'), id: z.string(), name: z.string(), input: z.unknown() })
const toolResult = z.object({ type: z.literal('tool_result'), tool_use_id: z.string(), is_error: z.boolean().optional() })

/** Those of these parts that have this form. */
const among = <T>(parts: unknown[], form: z.ZodType<T>): T[] =>
  parts.flatMap((part) => { const read = form.safeParse(part); return read.success ? [read.data] : [] })

/** `error` is the program's own word for the reason, and `resetsAt` the time of a limit that was reached, in seconds. */
function whyFailed(error: string | undefined, words: string, resetsAt: number | null | undefined): Ending {
  if (error === 'authentication_failed' && /\/login/.test(words)) {
    return failed('Claude Code is not signed in. Open Terminal, enter “claude auth login” and sign in there. Then send your message again.')
  }
  if (error === 'rate_limit' && (resetsAt !== undefined || /\bhit your\b/.test(words))) {
    return failed('Your Claude plan has reached its limit. You can send your message again when it ends.', resetsAt ? resetsAt * 1000 : null)
  }
  // Neither its words nor its reason: both are text from outside.
  noteError('Claude Code could not answer')
  return failed(`Claude Code could not answer.${quoted(words)} Send your message again.`)
}

/**
 * It keeps a session for some weeks only. These words are in version 2.1.358. Whether they come with the result or as an error was
 * not seen, so both count.
 */
const forgets = (words: string): boolean => words.includes('No conversation found with session ID')

/** What the lines of one start mean. `goesOn` says whether it was asked to go on with a session. */
function reader(goesOn: boolean): Start['read'] {
  let error: string | undefined
  let resetsAt: number | null | undefined
  let wroteAny = false
  /** The last thing was a text, so that another one needs a line between them. */
  let afterText = false
  const write = (text: string): AgentEvent[] => {
    wroteAny = afterText = true
    return [{ type: 'text', text }]
  }
  return (said) => {
    const line = LINES.safeParse(said).data
    if (!line) return []
    if (line.type === 'system') {
      const { claude_code_version: version, session_id: session, tools } = line
      // The options say so already. Another version may not listen to them.
      if (!tools.every((tool) => OUR_TOOLS.test(tool))) {
        return [failed(`This version of Claude Code (${version}) can do more on your Mac than HiggsFlow allows, so it was stopped. Look for a new version of HiggsFlow.`)]
      }
      return [{
        type: 'started', session, notes: [
          ...(line.apiKeySource === 'none' ? [] : ['It uses the API key that is set on this Mac, not your plan. Anthropic charges for that.']),
          ...(version === TRIED ? [] : [`HiggsFlow was tried with Claude Code ${TRIED}, and this is ${version}.`]),
        ],
      }]
    }
    if (line.type === 'stream_event') {
      if (line.event.type === 'content_block_delta') return write(line.event.delta.text)
      return afterText ? write('\n\n') : []
    }
    if (line.type === 'rate_limit_event') {
      // It comes with every answer. "allowed_warning" still is an answer.
      const { status, resetsAt: ends = null } = line.rate_limit_info
      resetsAt = status === 'rejected' ? ends : undefined
      return []
    }
    if (line.type === 'assistant') {
      error = line.error
      return among(line.message.content, toolUse).map(({ id, name, input }) => {
        afterText = false
        return { type: 'action begun', id, name: name.replace(OUR_TOOLS, ''), input }
      })
    }
    if (line.type === 'user') {
      return among(line.message.content, toolResult).map(({ tool_use_id: id, is_error: failed = false }) => ({ type: 'action ended', id, failed }))
    }
    // Its `subtype` says "success" even then.
    if (line.is_error) {
      const words = [line.result, ...line.errors].filter(Boolean).join('\n')
      return [goesOn && forgets(words) ? { state: 'forgotten' } : whyFailed(error, words, resetsAt)]
    }
    return [...(!wroteAny && line.result ? write(line.result) : []), { state: 'done' }]
  }
}

export const claudeCode: AgentProgram = {
  id: 'claude',
  start: ({ text, session }, env) => ({
    args: [...OPTIONS, '--system-prompt', INSTRUCTION, ...(session ? ['--resume', session] : [])],
    input: `${JSON.stringify({ type: 'user', message: { role: 'user', content: asMessage(text) }, parent_tool_use_id: null })}\n`,
    env: environment(env),
    read: reader(session !== null),
    readErrors: (errors) => (session !== null && forgets(errors) ? { state: 'forgotten' } : undefined),
  }),
}
