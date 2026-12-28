import { useEffect } from 'react'
import { create } from 'zustand'
import type { AgentAccess } from '../../shared/agents'
import type { AgentsAnswer } from '../../shared/connection'
import { showReady } from './actions/projectFiles'
import { tell, tellToo } from './core'
import { endWork } from './watching'

/** How things stand with the connected Agents, as far as the window knows. `null` until it was told. */
export const useAgents = create<{ access: AgentAccess | null }>(() => ({ access: null }))

async function look(): Promise<AgentAccess | null> {
  const access = await window.higgsflow.agentAccess().catch(() => null)
  if (access) useAgents.setState({ access })
  return access
}

/** Said at the start, because Agents that worked yesterday fail today and the user does not look at their screen by chance. */
export async function tellIfNoAgentCanConnect(): Promise<void> {
  const access = await look()
  if (access?.problem && access.agents.length) tellToo(['No Agent can reach HiggsFlow now. “Connect an agent” says why and what to do.'])
}

const LOOK_AGAIN_MS = 2000

/** How things stand with the Agents. It is asked for again and again, so that the user sees one arrive. `null` until known. */
export function useAgentAccess(): AgentAccess | null {
  useEffect(() => {
    void look()
    const timer = setInterval(() => void look(), LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [])
  return useAgents(({ access }) => access)
}

/** Waits for what the user wants with the Agents, and takes over how things stand then. */
export async function answeredAbout<Answer extends AgentsAnswer>(asking: Promise<Answer>): Promise<Answer> {
  const answer = await asking
  if (answer.ok) useAgents.setState({ access: answer.access })
  // Something may be different all the same: an Agent is stopped also when that could not be saved.
  else await look()
  return answer
}

/** One press, wherever the user sees an Agent. Nothing more of it happens after that, until they let it continue. */
export async function stopAgent(name: string): Promise<void> {
  const answer = await answeredAbout(window.higgsflow.stopConnectedAgent(name))
  endWork(name)
  tell(answer.ok ? null : [answer.reason])
}

export async function letAgentContinue(name: string): Promise<void> {
  const answer = await answeredAbout(window.higgsflow.letAgentContinue(name))
  tell(answer.ok ? null : [answer.reason])
  // It was told to wait for the user, and hears of nothing by itself.
  if (answer.ok) showReady(`${name} may go on. Tell it so in its own window.`)
}
