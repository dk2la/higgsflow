import { Bot } from 'lucide-react'
import { projectName } from '../../../shared/names'
import { openProject } from '../actions/projects'
import { letAgentContinue, stopAgent, useAgents } from '../agents'
import { useApprovals } from '../approvals'
import { useOpenRow, useProjects } from '../copy'
import { followAgent, stopFollowing, useWatching } from '../watching'

/**
 * The Agents that work now or wait for the user, and where. The one the user follows stays in the list while it does nothing, and
 * one they stopped until they let it continue.
 */
export function AgentsAtWork() {
  const atWork = useWatching((watching) => watching.atWork)
  const following = useWatching((watching) => watching.following)
  const approvals = useApprovals((state) => state.approvals)
  const access = useAgents((agents) => agents.access)
  const stopped = access?.agents.flatMap((agent) => (agent.stopped ? agent.name : [])) ?? []
  const open = useOpenRow()
  const projects = useProjects()
  /** Where each Agent that waits for the user asks first. */
  const asking = new Map(approvals.toReversed().map(({ agent, project }) => [agent, project.id]))
  const places = new Map([...atWork.map(({ name, projectId }) => [name, projectId] as const), ...asking])
  if (following !== null && !places.has(following)) places.set(following, null)
  for (const name of stopped) places.delete(name)
  if (!places.size && !stopped.length) return null
  return (
    <ul className="at-work" aria-label="Agents at work">
      {[...places].map(([name, projectId]) => {
        const elsewhere = projects.find((project) => project.id === projectId && project.id !== open?.id)
        const isFollowed = following === name
        const isAtWork = atWork.some((agent) => agent.name === name)
        const doing = asking.has(name) ? ' asks you' : elsewhere ? ' works' : isAtWork ? ' is working' : ''
        return (
          <li key={name} className="floating">
            <Bot />
            <span className="grow"><b>{name}</b>{doing}{elsewhere && ` in “${projectName(elsewhere.name)}”`}</span>
            {elsewhere
              ? <button className="secondary" onClick={() => openProject(elsewhere.id)}>Go there</button>
              : <button className="secondary" aria-pressed={isFollowed} onClick={() => (isFollowed ? stopFollowing() : followAgent(name))}>{isFollowed ? 'Following' : 'Follow'}</button>}
            <button className="secondary" onClick={() => void stopAgent(name)}>Stop</button>
          </li>
        )
      })}
      {stopped.map((name) => (
        <li key={name} className="floating">
          <Bot />
          <span className="grow"><b>{name}</b> is stopped</span>
          <button className="secondary" onClick={() => void letAgentContinue(name)}>Let it continue</button>
        </li>
      ))}
    </ul>
  )
}
