import { z } from 'zod'
import { WAIT_SECONDS } from '../shared/agents'
import type { SignIn } from '../shared/chat'
import { noteError } from '../shared/errorNotes'
import { failed, firstText, quoted, SECRET, usedItsOwn, type AgentEvent, type AgentProgram, type Ending, type Question, type Start } from './chatRunner'
import { INSTRUCTION } from './instruction'

/**
 * The version whose options, output and own tools are known, from its source (tag rust-v0.180.0) and its documentation. It cannot be
 * asked which tools it has, so no other version is started unless the user allows that one.
 */
export const KNOWN = '0.180.0'

/** All that gives it something of its own to do, or runs something the user has set up. It does not start with a name it does not know. */
const OFF = [
  'shell_tool', 'unified_exec', 'shell_snapshot', 'view_image', 'image_generation', 'sleep_tool', 'goals', 'memories',
  'multi_agent', 'multi_agent_v2', 'standalone_web_search', 'web_search_request',
  'apps', 'plugins', 'remote_plugin', 'tool_suggest', 'hooks', 'skill_mcp_dependency_install', 'workspace_dependencies',
  'browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'in_app_browser', 'computer_use',
  // OpenAI could switch something on from afar.
  'statsig_gates',
]

const OUR_SERVER = 'higgsflow'

/** What it is told in place of the user's own settings. Neither the message nor the secret is here, because other programs can see it. */
const settings = ({ address }: Question['access']): Record<string, string | number | boolean> => ({
  developer_instructions: INSTRUCTION,
  // Nobody is there to be asked.
  approval_policy: 'never',
  web_search: 'disabled',
  'agents.enabled': false,
  'tools.update_plan.enabled': false,
  'tools.experimental_request_user_input.enabled': false,
  'skills.include_instructions': false,
  'skills.bundled.enabled': false,
  'cloud.skills.enabled': false,
  // Nothing about folders, whose names tell who the user is, and no instructions that lie in them.
  include_environment_context: false,
  project_doc_max_bytes: 0,
  // The user may have said so in the settings that are not read.
  'analytics.enabled': false,
  [`mcp_servers.${OUR_SERVER}.url`]: address,
  [`mcp_servers.${OUR_SERVER}.bearer_token_env_var`]: SECRET,
  // It would answer without the Board, and not say so.
  [`mcp_servers.${OUR_SERVER}.required`]: true,
  // HiggsFlow asks the user itself where that is needed.
  [`mcp_servers.${OUR_SERVER}.default_tools_approval_mode`]: 'approve',
  [`mcp_servers.${OUR_SERVER}.startup_timeout_sec`]: 30,
  [`mcp_servers.${OUR_SERVER}.tool_timeout_sec`]: WAIT_SECONDS,
})

/** The sandbox has to stand before `resume`, which does not know it. The message comes from the standard input. */
const options = ({ session, access }: Question): string[] => [
  'exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
  ...OFF.flatMap((feature) => ['--disable', feature]),
  // The values are TOML, which writes all that is used here like JSON.
  ...Object.entries(settings(access)).flatMap(([name, value]) => ['-c', `${name}=${JSON.stringify(value)}`]),
  ...(session ? ['resume', session] : []), '-',
]

/** What tells the program that it was started by itself. It is there when HiggsFlow was started by Codex. */
const ANOTHER_SESSION = /^CODEX_(THREAD_ID|SESSION_ID|CI|TOOL_CALL|INTERNAL|SANDBOX|PERMISSION|NETWORK|MCP_PARENT|EXEC_SERVER)/

const environment = (env: NodeJS.ProcessEnv, secret: string): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(env).filter(([name]) => !ANOTHER_SESSION.test(name))), [SECRET]: secret,
  // It gets no computer to work on. Its tool for changing files cannot be switched off, but then finds nothing to change.
  CODEX_EXEC_SERVER_URL: 'none',
})

/** Only its kind has to be there. Whatever else is missing or new, a tool of its own is not passed over. */
const ITEM = z.object({
  id: z.string().catch(''), type: z.string(), text: z.string().catch(''),
  server: z.string().catch(''), tool: z.string().catch(''), arguments: z.unknown().optional(), status: z.string().catch(''),
  result: z.object({ content: z.array(z.unknown()) }).nullish().catch(null), error: z.object({ message: z.string() }).nullish().catch(null),
})
type Item = z.infer<typeof ITEM>
/** The lines that matter here, as far as they matter. All others are passed over: every version adds some. */
const LINES = z.discriminatedUnion('type', [
  z.object({ type: z.literal('thread.started'), thread_id: z.string() }),
  z.object({ type: z.literal('item.started'), item: ITEM }),
  z.object({ type: z.literal('item.completed'), item: ITEM }),
  z.object({ type: z.literal('turn.completed') }),
  z.object({ type: z.literal('turn.failed'), error: z.object({ message: z.string() }) }),
])

/** Kinds of things it does or tells without any tool. */
const NO_TOOL = ['agent_message', 'reasoning', 'todo_list', 'error']
/** Those with which it finds and uses the tools it was given, and tells its plan. They reach nothing else. */
const HARMLESS = ['exec', 'wait', 'tool_search', 'update_plan', 'request_user_input', 'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']

const isOurs = ({ type, server, tool }: Item) => type === 'mcp_tool_call' && server === OUR_SERVER && !HARMLESS.includes(tool)
/** What it used although it should have nothing but our tools, or `null`. */
function foreign(item: Item): string | null {
  const { type, server, tool } = item
  if (NO_TOOL.includes(type) || isOurs(item)) return null
  // Without a server it asks all of them, and calls that "codex".
  if (type === 'mcp_tool_call' && HARMLESS.includes(tool) && (server === OUR_SERVER || server === 'codex')) return null
  // One that was never begun, for example because its input was wrong.
  if (type === 'tool_call' && (HARMLESS.includes(tool) || tool.startsWith(`mcp__${OUR_SERVER}`))) return null
  return type === 'mcp_tool_call' ? `${server}: ${tool}` : tool || type
}

/** It says when the limit ends only in words, by the clock of the Mac: "3:05 PM" today, else "Dec 29th, 2026 3:05 PM". */
function endOfLimit(words: string): number | null {
  const [, day, year, time] = /try again at (?:(\w{3} \d{1,2})(?:st|nd|rd|th), (\d{4}) )?(\d{1,2}:\d{2} [AP]M)\./i.exec(words) ?? []
  if (!time) return null
  const until = new Date(`${day && year ? `${day}, ${year}` : new Date().toDateString()} ${time}`).getTime()
  return Number.isNaN(until) ? null : until
}

const NOT_SIGNED_IN = failed('Codex is not signed in. Open Terminal, enter “codex login” and sign in there. Then send your message again.')

function whyFailed(words: string): Ending {
  if (/\bsign in again\b/.test(words)) return NOT_SIGNED_IN
  if (/^You[’']ve hit your usage limit\b/.test(words)) {
    return failed('Your ChatGPT plan has reached its limit. You can send your message again when it ends.', endOfLimit(words))
  }
  // Its words are text from outside.
  noteError('Codex could not answer')
  return failed(`Codex could not answer.${quoted(words)} Send your message again.`)
}

/** What the lines of one start mean. */
function reader(notes: string[]): Start['read'] {
  /** The last thing was a text, so that another one needs a line between them. */
  let afterText = false
  const begun = new Set<string>()
  const begins = ({ id, tool, arguments: input }: Item): AgentEvent[] => {
    if (begun.has(id)) return []
    begun.add(id)
    afterText = false
    return [{ type: 'action begun', id, name: tool, input }]
  }
  return (said) => {
    const line = LINES.safeParse(said).data
    if (!line) return []
    if (line.type === 'thread.started') return [{ type: 'started', session: line.thread_id, notes }]
    if (line.type === 'turn.completed') return [{ state: 'done' }]
    if (line.type === 'turn.failed') return [whyFailed(line.error.message)]
    const { item } = line
    const used = foreign(item)
    if (used !== null) return [usedItsOwn('codex', used)]
    if (line.type === 'item.started') return isOurs(item) ? begins(item) : []
    if (item.type === 'agent_message' && item.text) {
      // Each one comes when it is complete.
      const text = afterText ? `\n\n${item.text}` : item.text
      afterText = true
      return [{ type: 'text', text }]
    }
    if (!isOurs(item)) return []
    return [...begins(item), { type: 'action ended', id: item.id, failed: item.status !== 'completed', answer: item.error?.message ?? firstText(item.result?.content ?? []) }]
  }
}

const numbers = (version: string) => version.split(/[.-]/).slice(0, 3).map(Number)
function isOlder(version: string): boolean {
  const [those, ours] = [numbers(version), numbers(KNOWN)]
  const differs = those.findIndex((number, index) => number !== ours[index])
  return differs !== -1 && those[differs]! < ours[differs]!
}

/** Why this version is not started, or `null`. */
function refusal(version: string | undefined, allowed: ReadonlySet<string>): Ending | null {
  if (!version) return failed('HiggsFlow could not find out which version of Codex this is, so it was not started. Update Codex, then send your message again.')
  if (version === KNOWN || allowed.has(version)) return null
  if (isOlder(version)) {
    return failed(`This is Codex ${version}. HiggsFlow needs version ${KNOWN}, because it does not know what an older one can do on your Mac. Update Codex, then send your message again.`)
  }
  return {
    ...failed(`HiggsFlow knows Codex ${KNOWN}, and this is ${version}. It may have new tools of its own, which HiggsFlow cannot switch off, so it was not started. Look for a new version of HiggsFlow, or use this one all the same.`),
    unknownVersion: version,
  }
}

/** These words are in version 0.180.0. */
function signIn(printed: string, env: NodeJS.ProcessEnv): SignIn {
  // It says nothing of this key, which takes the place of the sign-in.
  if (env.CODEX_API_KEY) return { paidBy: 'use' }
  if (/^Logged in using ChatGPT$/m.test(printed)) return { paidBy: 'plan' }
  if (/^API key configured\b/m.test(printed)) return { paidBy: 'use' }
  return /^Logged in using Amazon Bedrock\b/m.test(printed) ? { paidBy: 'use', through: 'Amazon Bedrock' } : { paidBy: 'unknown' }
}

export const codex: AgentProgram = {
  id: 'codex',
  signIn: { args: ['login', 'status'], read: signIn },
  saysVersion: ['--version'],
  start(question, env, _file, printed) {
    const version = /\b\d+\.\d+\.\d+(-[\w.]+)?/.exec(printed)?.[0]
    const reason = refusal(version, question.allowed)
    if (reason) return reason
    const { session, access, text } = question
    return {
      args: options(question),
      input: text,
      env: environment(env, access.secret),
      read: reader([
        ...(env.CODEX_API_KEY ? ['It uses the API key that is set on this Mac, not your plan. OpenAI charges for that.'] : []),
        ...(version === KNOWN ? [] : [`HiggsFlow knows Codex ${KNOWN}, and this is ${version}. It is stopped when it uses a tool of its own.`]),
      ]),
      readErrors(errors) {
        // These words are in version 0.180.0.
        if (session !== null && errors.includes('no rollout found for thread id')) return { state: 'forgotten' }
        if (errors.includes('Not logged in')) return NOT_SIGNED_IN
        if (errors.includes('required MCP servers failed to initialize')) return failed('Codex did not reach the board, so it did not answer. Send your message again.')
        return undefined
      },
    }
  },
}
