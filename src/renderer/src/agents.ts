import { useEffect, useState } from 'react'
import type { AgentAccess } from '../../shared/agents'
import { tellToo } from './core'

/** Said at the start, because Agents that worked yesterday fail today and the user does not look at their screen by chance. */
export async function tellIfNoAgentCanConnect(): Promise<void> {
  const access = await window.higgsflow.agentAccess().catch(() => null)
  if (access?.problem && access.agents.length) tellToo(['No Agent can reach HiggsFlow now. “Connect an agent” says why and what to do.'])
}

const LOOK_AGAIN_MS = 2000

/** How things stand with the Agents. It is asked for again and again, so that the user sees one arrive. `null` until known. */
export function useAgentAccess() {
  const [access, setAccess] = useState<AgentAccess | null>(null)
  useEffect(() => {
    const look = () => void window.higgsflow.agentAccess().then(setAccess, () => {})
    look()
    const timer = setInterval(look, LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [])
  return [access, setAccess] as const
}
