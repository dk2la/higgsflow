import { z } from 'zod'
import { serverForClaudeCode } from '../shared/agents'
import type { SignIn } from '../shared/chat'
import { noteError } from '../shared/errorNotes'
import { failed, firstText, forbidden, parsed, quoted, SECRET, usedItsOwn, type AgentEvent, type AgentProgram, type Ending, type Question, type Start } from './chatRunner'
import { INSTRUCTION } from './instruction'

/** The version whose options and output were tried. They change often. */
export const TRIED = '2.1.358'

/**
 * They were tried together, so none of them is changed without trying them again. Neither the message nor the secret is among them,
 * because other programs can see those. `server` is a file with our server.
 */
const options = (server: string): string[] => [
  '--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
  // None of its own tools. Without `--restricted` a path after an @ in a message would still send that file to Anthropic.
  '--tools', '', '--restricted',
  // Nothing the user has set up for work in a terminal, such as hooks and servers, and nobody is asked for anything.
  '--setting-sources', '', '--strict-mcp-config', '--mcp-config', server,
  '--disable-slash-commands', '--permission-mode', 'dontAsk', '--no-chrome',
]

/** The only server it gets, and how it names the tools of that. */
const OUR_SERVER = 'higgsflow'
const OUR_TOOLS = new RegExp(`^mcp__${OUR_SERVER}__`)
/** It puts the secret in place of this by itself. */
const settings = ({ address }: Question['access']): string =>
  JSON.stringify({ mcpServers: { [OUR_SERVER]: serverForClaudeCode(address, `Bearer \${${SECRET}}`) } })

/** What tells the program that it was started by itself. It is there when HiggsFlow was started from a terminal in which Claude Code runs. */
const ANOTHER_SESSION = /^CLAUDE(CODE|_PID|_EFFORT|_AGENT_SDK_VERSION|_CODE_(CHILD|SESSION|MESSAGING|ENTRYPOINT|EXECPATH|STARTER|TASK)\w*)$/

function environment(env: NodeJS.ProcessEnv, secret: string): NodeJS.ProcessEnv {
  const own = Object.entries(env).filter(([name]) => !ANOTHER_SESSION.test(name))
  return {
    ...Object.fromEntries(own), [SECRET]: secret,
    // Notes it made or found elsewhere have nothing to do with the chat.
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    // By its documentation it can have a server of its own for pages on claude.ai, whatever it is given.
    CLAUDE_CODE_DISABLE_ARTIFACT: '1',
  }
}

/** The lines that matter here, as far as they matter. All others are passed over: every version adds some. Only the first one has to be read. */
const LINES = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('system'), subtype: z.literal('init'),
    session_id: z.string(), claude_code_version: z.string(), tools: z.array(z.string()), apiKeySource: z.string().default('none'),
    mcp_servers: z.array(z.object({ name: z.string(), status: z.string() })).default([]),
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
const firstLine = z.object({ type: z.literal('system'), subtype: z.literal('init') })
/** Anthropic runs some tools itself, and calls their use by other names, such as "server_tool_use". */
const anyUse = z.object({ type: z.string().endsWith('tool_use'), id: z.string().catch(''), name: z.string().catch(''), input: z.unknown() })
const toolResult = z.object({
  type: z.literal('tool_result'), tool_use_id: z.string(), is_error: z.boolean().optional(),
  content: z.union([z.string().transform((text) => [{ type: 'text', text }]), z.array(z.unknown())]).catch([]),
})

/** What may come before the first line, or in place of it: nothing is done then. */
const maybeFirst = (line: z.output<typeof LINES>): boolean => ['system', 'rate_limit_event'].includes(line.type) || (line.type === 'result' && line.is_error)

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
  /** Its first line says what it can do. Until that is known, it may not do anything. */
  let isKnown = false
  const write = (text: string): AgentEvent[] => {
    wroteAny = afterText = true
    return [{ type: 'text', text }]
  }
  return (said) => {
    const line = LINES.safeParse(said).data
    const canDoUnknown = !isKnown && (line ? !maybeFirst(line) : firstLine.safeParse(said).success)
    if (canDoUnknown) return [forbidden('HiggsFlow could not read what this version of Claude Code can do on your Mac')]
    if (!line) return []
    if (line.type === 'system') {
      isKnown = true
      const { claude_code_version: version, session_id: session, tools, mcp_servers: servers } = line
      // The options say so already. Another version may not listen to them.
      if (!tools.every((tool) => OUR_TOOLS.test(tool)) || servers.some(({ name }) => name !== OUR_SERVER)) {
        return [forbidden(`This version of Claude Code (${version}) can do more on your Mac than HiggsFlow allows`)]
      }
      return [{
        type: 'started', session, notes: [
          // "pending" is no failure: it goes on connecting.
          ...(['connected', 'pending'].includes(servers[0]?.status ?? '') ? [] : ['Claude Code did not reach the board this time, so it can only talk. Send another message to try again.']),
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
      return among(line.message.content, anyUse).map(({ id, name, input }) => {
        // By the options it has none. Another version may not listen to them.
        if (!OUR_TOOLS.test(name)) return usedItsOwn('claude', name)
        afterText = false
        return { type: 'action begun', id, name: name.replace(OUR_TOOLS, ''), input }
      })
    }
    if (line.type === 'user') {
      return among(line.message.content, toolResult).map(({ tool_use_id: id, is_error: failed = false, content }) =>
        ({ type: 'action ended', id, failed, answer: firstText(content) }))
    }
    // Its `subtype` says "success" even then.
    if (line.is_error) {
      const words = [line.result, ...line.errors].filter(Boolean).join('\n')
      return [goesOn && forgets(words) ? { state: 'forgotten' } : whyFailed(error, words, resetsAt)]
    }
    return [...(!wroteAny && line.result ? write(line.result) : []), { state: 'done' }]
  }
}

/** The clouds in which it can be answered instead, by the variables that say so. */
const CLOUDS: Record<string, string> = {
  BEDROCK: 'Amazon Bedrock', MANTLE: 'Amazon Bedrock', ANTHROPIC_AWS: 'Amazon Web Services', VERTEX: 'Google Vertex AI', ANTHROPIC_GOOGLE_CLOUD: 'Google Cloud', FOUNDRY: 'Microsoft Foundry',
}
/** They come before the plan, too, and do not tell who pays: a server of somebody else, or an account that is not the user's own. */
const OTHER_WAYS = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID']
const STATUS = z.object({ authMethod: z.string(), apiProvider: z.string().catch('firstParty'), apiKeySource: z.string().nullish().catch(null), subscriptionType: z.string().nullish().catch(null) })

/** The order is that of its documentation, "Authentication precedence". */
function signIn(printed: string, env: NodeJS.ProcessEnv): SignIn {
  const isOn = (name: string) => !['', '0', 'false', 'no', 'off'].includes((env[name] ?? '').toLowerCase())
  const cloud = Object.keys(CLOUDS).find((name) => isOn(`CLAUDE_CODE_USE_${name}`))
  if (cloud) return { paidBy: 'use', through: CLOUDS[cloud]! }
  if (OTHER_WAYS.some((name) => env[name])) return { paidBy: 'unknown' }
  if (env.ANTHROPIC_API_KEY) return { paidBy: 'use' }
  const status = STATUS.safeParse(parsed(printed)).data
  if (status?.apiProvider !== 'firstParty') return { paidBy: 'unknown' }
  if (status.authMethod === 'api_key' || (status.apiKeySource && status.apiKeySource !== 'none')) return { paidBy: 'use' }
  // An account can also be one that is charged for each answer. Then no plan is named.
  return { paidBy: status.authMethod === 'claude.ai' && status.subscriptionType ? 'plan' : 'unknown' }
}

export const claudeCode: AgentProgram = {
  id: 'claude',
  signIn: { args: ['auth', 'status'], read: signIn },
  start: ({ text, session, access }, env, file) => ({
    args: [...options(file), '--system-prompt', INSTRUCTION, ...(session ? ['--resume', session] : []), '--allowedTools', `mcp__${OUR_SERVER}`],
    input: `${JSON.stringify({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null })}\n`,
    env: environment(env, access.secret),
    settings: settings(access),
    read: reader(session !== null),
    readErrors: (errors) => (session !== null && forgets(errors) ? { state: 'forgotten' } : undefined),
  }),
}
