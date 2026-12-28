/** An Agent the user let in. */
export interface ConnectedAgent {
  id: string
  /** The user chose it, and no other connected Agent has it. It stands in the Activity, whatever the program calls itself. */
  name: string
  connectedAt: number
  /** When it last asked for anything. `null` if it never did. */
  lastActive: number | null
  /** Whether the user stopped it. It is then refused everything until they let it continue. */
  stopped: boolean
}

/** What the user sees of the Agent server. */
export interface AgentAccess {
  /** Where Agents connect. */
  address: string
  /** Why no Agent can connect now, and what to do. `null` while they can. */
  problem: string | null
  /** In the order they were connected. */
  agents: ConnectedAgent[]
}

/** The programs whose setup HiggsFlow knows, and any other that speaks MCP. */
export const PROGRAMS = ['Claude Code', 'Codex', 'Another program'] as const
export type Program = (typeof PROGRAMS)[number]

/** How long a program waits for one answer, because the user may have to decide something meanwhile. */
export const WAIT_SECONDS = 120

/** The HiggsFlow server, as Claude Code has it in its settings. */
export const serverForClaudeCode = (address: string, authorization: string) =>
  ({ type: 'http', url: address, headers: { Authorization: authorization }, timeout: WAIT_SECONDS * 1000 })

/** What the user copies into the program, each piece with its name. The secret is in it, so it can be shown only once. */
export function toPaste(program: Program, address: string, secret: string): { label: string; text: string }[] {
  const authorization = `Bearer ${secret}`
  if (program === 'Claude Code') {
    return [{ label: 'Command', text: `claude mcp add-json --scope user higgsflow '${JSON.stringify(serverForClaudeCode(address, authorization))}'` }]
  }
  if (program === 'Codex') {
    return [{
      label: 'Settings',
      text: `[mcp_servers.higgsflow]
url = "${address}"
http_headers = { Authorization = "${authorization}" }
startup_timeout_sec = 30
tool_timeout_sec = ${WAIT_SECONDS}`,
    }]
  }
  return [{ label: 'Address', text: address }, { label: 'Secret', text: secret }]
}

/** When an Agent was last active, in the words of the list. */
export function lastSeen(at: number | null, now: number): string {
  if (at === null) return 'not used yet'
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'active just now'
  if (minutes < 60) return `active ${minutes} min ago`
  if (minutes < 24 * 60) return `active ${Math.floor(minutes / 60)} h ago`
  return `active on ${new Date(at).toLocaleDateString('en-GB', { dateStyle: 'long' })}`
}
