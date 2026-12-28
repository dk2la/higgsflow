import { Bot } from 'lucide-react'
import { openProject } from '../actions/projects'
import { useOpenRow, useProjects } from '../copy'
import { followAgent, stopFollowing, useWatching } from '../watching'

/** The Agents that work now, and where. The one the user follows stays in the list while it does nothing. */
export function AgentsAtWork() {
  const atWork = useWatching((watching) => watching.atWork)
  const following = useWatching((watching) => watching.following)
  const open = useOpenRow()
  const projects = useProjects()
  const resting = following !== null && !atWork.some(({ name }) => name === following)
  const agents = resting ? [...atWork, { name: following, projectId: null }] : atWork
  if (!agents.length) return null
  return (
    <ul className="at-work" aria-label="Agents at work">
      {agents.map(({ name, projectId }) => {
        const elsewhere = projects.find((project) => project.id === projectId && project.id !== open?.id)
        const isFollowed = following === name
        return (
          <li key={name} className="floating">
            <Bot />
            <span className="grow"><b>{name}</b>{elsewhere ? ` works in “${elsewhere.name || 'Untitled project'}”` : resting && isFollowed ? '' : ' is working'}</span>
            {elsewhere
              ? <button className="secondary" onClick={() => openProject(elsewhere.id)}>Go there</button>
              : <button className="secondary" aria-pressed={isFollowed} onClick={() => (isFollowed ? stopFollowing() : followAgent(name))}>{isFollowed ? 'Following' : 'Follow'}</button>}
          </li>
        )
      })}
    </ul>
  )
}
