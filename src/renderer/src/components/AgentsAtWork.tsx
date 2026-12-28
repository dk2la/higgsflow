import { Bot } from 'lucide-react'
import { openProject } from '../actions/projects'
import { useApprovals } from '../approvals'
import { useOpenRow, useProjects } from '../copy'
import { followAgent, stopFollowing, useWatching } from '../watching'

/** The Agents that work now or wait for the user, and where. The one the user follows stays in the list while it does nothing. */
export function AgentsAtWork() {
  const atWork = useWatching((watching) => watching.atWork)
  const following = useWatching((watching) => watching.following)
  const approvals = useApprovals((state) => state.approvals)
  const open = useOpenRow()
  const projects = useProjects()
  /** Where each Agent that waits for the user asks first. */
  const asking = new Map(approvals.toReversed().map(({ agent, project }) => [agent, project.id]))
  const places = new Map([...atWork.map(({ name, projectId }) => [name, projectId] as const), ...asking])
  if (following !== null && !places.has(following)) places.set(following, null)
  if (!places.size) return null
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
            <span className="grow"><b>{name}</b>{doing}{elsewhere && ` in “${elsewhere.name || 'Untitled project'}”`}</span>
            {elsewhere
              ? <button className="secondary" onClick={() => openProject(elsewhere.id)}>Go there</button>
              : <button className="secondary" aria-pressed={isFollowed} onClick={() => (isFollowed ? stopFollowing() : followAgent(name))}>{isFollowed ? 'Following' : 'Follow'}</button>}
          </li>
        )
      })}
    </ul>
  )
}
