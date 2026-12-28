import { Check, Copy, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { lastSeen, PROGRAMS, toPaste, type AgentAccess, type ConnectedAgent, type Program } from '../../../shared/agents'
import type { AgentsAnswer } from '../../../shared/connection'
import { answeredAbout, letAgentContinue, stopAgent, useAgentAccess } from '../agents'
import { endWork } from '../watching'
import { close, Modal } from './Modal'

/** Where it goes, and what may be in the way. */
const HOW: Record<Program, ReactNode> = {
  'Claude Code': <>Run this in a terminal, then start Claude Code. If it says that higgsflow already exists, run <code>claude mcp remove higgsflow --scope user</code> first.</>,
  Codex: <>Add this to the end of <code>~/.codex/config.toml</code>, then start Codex. If the file has a part named higgsflow already, replace that.</>,
  'Another program': <>Add an MCP server with this address to the program (the type is HTTP), and let it send the header <code>Authorization: Bearer</code> with the secret after it.</>,
}

function Piece({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => void window.higgsflow.copyText(text).then(() => setCopied(true))
  return (
    <div className="piece">
      <div className="line">
        <span className="label">{label}</span>
        <button className="secondary" onClick={copy}>{copied ? <Check /> : <Copy />}{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <pre>{text}</pre>
    </div>
  )
}

/** What the user pastes. The secret is in it, and nowhere else: when this closes, it is gone. */
interface Given { program: Program; agentId: string; name: string; address: string; secret: string }

function ToPaste({ given: { program, name, address, secret }, done }: { given: Given; done: () => void }) {
  return (
    <>
      <p className="hint">{HOW[program]}</p>
      {toPaste(program, address, secret).map((piece) => <Piece key={piece.label} {...piece} />)}
      <p className="hint note">It holds the secret of “{name}” and is shown only now. Whoever has it can use HiggsFlow on this Mac.</p>
      <div className="answer"><button className="secondary" onClick={done}>Done</button></div>
    </>
  )
}

function Choose({ connect }: { connect: (program: Program, name: string) => void }) {
  const [program, setProgram] = useState<Program>('Claude Code')
  /** `null` while the user has not typed one. */
  const [typed, setTyped] = useState<string | null>(null)
  const name = typed ?? (program === 'Another program' ? '' : program)
  return (
    <form onSubmit={(event) => { event.preventDefault(); connect(program, name) }}>
      <p className="hint">
        An agent works on your boards from its own window, for as long as HiggsFlow is open. It can do what you can do, but
        HiggsFlow asks you before it deletes a project, and before it spends credits, unless they fit into a budget you gave the
        project. Each one gets a secret of its own, so you can take the access of one away without disturbing the others.
      </p>
      <div className="tabs" role="group" aria-label="Program">
        {PROGRAMS.map((each) => (
          <button key={each} type="button" aria-pressed={program === each} onClick={() => setProgram(each)}>{each}</button>
        ))}
      </div>
      <div className="line">
        <label className="label" htmlFor="agent-name">Name</label>
        <input id="agent-name" className="field" placeholder="As it stands in the list of agents" autoFocus value={name} onChange={(event) => setTyped(event.target.value)} />
        <button className="primary" disabled={!name.trim()}>Connect</button>
      </div>
    </form>
  )
}

function Agents({ agents, remove }: { agents: AgentAccess['agents']; remove: (agent: ConnectedAgent) => void }) {
  if (!agents.length) return null
  return (
    <>
      <div className="label">Connected agents</div>
      <ul>
        {agents.map((agent) => {
          const { id, name, lastActive, stopped } = agent
          return (
            <li key={id} className="model-line">
              <span className="grow">{name}</span>
              <span>{stopped ? 'stopped' : lastSeen(lastActive, Date.now())}</span>
              {stopped
                ? <button className="secondary" onClick={() => void letAgentContinue(name)}>Let it continue</button>
                : <button className="secondary" onClick={() => void stopAgent(name)}>Stop</button>}
              <button className="icon" title={`Remove ${name}`} onClick={() => remove(agent)}><X /></button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function ConnectAgent() {
  const access = useAgentAccess()
  const [given, setGiven] = useState<Given | null>(null)
  /** Why the last thing was not done. */
  const [refused, setRefused] = useState<string | null>(null)

  async function ask<Answer extends AgentsAnswer>(asking: Promise<Answer>): Promise<Extract<Answer, { ok: true }> | null> {
    const answer = await answeredAbout(asking)
    setRefused(answer.ok ? null : answer.reason)
    if (!answer.ok) return null
    return answer as Extract<Answer, { ok: true }>
  }
  async function connect(program: Program, name: string) {
    const answer = await ask(window.higgsflow.connectAgent(name))
    if (answer) setGiven({ program, agentId: answer.agent.id, name: answer.agent.name, address: answer.access.address, secret: answer.secret })
  }
  async function remove({ id, name }: ConnectedAgent) {
    if (!(await ask(window.higgsflow.removeAgent(id)))) return
    endWork(name)
    if (given?.agentId === id) setGiven(null)
  }

  const problem = access?.problem
  return (
    <Modal label="Connect an agent">
      <header>Connect an agent<button className="icon" title="Close" onClick={close}><X /></button></header>
      <div className="agents">
        {problem && (
          <div role="alert">
            <p className="hint note">{problem}</p>
            <div className="answer">
              <button className="secondary" onClick={() => void ask(window.higgsflow.useAnotherPort())}>Use another port</button>
              <button className="secondary" onClick={() => void ask(window.higgsflow.listenForAgents())}>Try again</button>
            </div>
          </div>
        )}
        {refused && <p className="hint note" role="alert">{refused}</p>}
        {given && <ToPaste given={given} done={() => setGiven(null)} />}
        {!given && !problem && access && <Choose connect={(program, name) => void connect(program, name)} />}
        {access && <Agents agents={access.agents} remove={(agent) => void remove(agent)} />}
      </div>
    </Modal>
  )
}
