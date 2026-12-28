/** An Agent the user let in. */
export interface ConnectedAgent {
  id: string
  /** The user chose it, and no other connected Agent has it. It stands in the Activity, whatever the program calls itself. */
  name: string
  connectedAt: number
  /** When it last asked for anything. `null` if it never did. */
  lastActive: number | null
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
