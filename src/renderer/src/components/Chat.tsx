import { useNodesStore, useReactFlow } from '@xyflow/react'
import { Check, CircleHelp, Ellipsis, History, RotateCcw, Square, SquarePen, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { useShallow } from 'zustand/shallow'
import type { AnswerPart, ChatMessage, ListedConversation, SentNode } from '../../../shared/chat'
import { idsIn, nodesOf, wordsOf, type DonePart } from '../../../shared/chatActions'
import { useApprovals } from '../approvals'
import { followChat, newConversation, openConversation, openLast, sendAgain, sendDraft, showConversations, useChat, write } from '../chat'
import { useCopy, useProject } from '../copy'
import { findProgram, usePrograms } from '../programs'
import { useView } from '../view'
import { leadToNodes } from '../watching'
import { Asked } from './Approvals'
import { KindIcon } from './kinds'
import { Markdown } from './Markdown'
import { Panel } from './Panel'

/** The user talks to the Agent of a program that is installed on their Mac, and goes on using the Board meanwhile. */
export function Chat() {
  const { id: projectId } = useProject()
  const choosing = useChat((chat) => chat.choosing)
  useEffect(() => { void openLast(projectId) }, [projectId])
  return choosing ? <Earlier projectId={projectId} /> : <OpenConversation projectId={projectId} />
}

function Actions({ projectId }: { projectId: string }) {
  const choosing = useChat((chat) => chat.choosing)
  return (
    <>
      <button className="icon" title="Earlier conversations" aria-pressed={choosing} onClick={showConversations}><History /></button>
      <button className="icon" title="New conversation" onClick={() => newConversation(projectId)}><SquarePen /></button>
    </>
  )
}

function OpenConversation({ projectId }: { projectId: string }) {
  const id = useChat((chat) => chat.open[projectId])
  /** `undefined` until they were read. */
  const messages = useChat((chat) => (id === undefined ? undefined : chat.messages[id]))
  useEffect(() => (id === undefined ? undefined : followChat(id)), [id])
  const place = usePrograms((places) => places.claude)
  const missing = place?.path === null
  useEffect(() => {
    const look = () => void findProgram('claude')
    look()
    if (!missing) return
    // The user may just have installed it.
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [missing])
  const scroll = useStayAtEnd(id, messages, useApprovals(({ approvals }) => approvals))
  const last = messages?.at(-1)
  return (
    <Panel
      title="Chat" wide action={<Actions projectId={projectId} />} scroll={scroll}
      foot={missing ? <NotInstalled /> : <Composer projectId={projectId} conversationId={id} last={last} />}
    >
      {messages?.length === 0 && (
        <p className="hint">
          Ask for a change on this board, for ideas or for a prompt. The nodes you select go along, so you can say “this one”. What the
          agent changes you can undo.
        </p>
      )}
      {messages?.map((message) => <Message key={message.id} conversationId={id!} message={message} isLast={message === last} />)}
    </Panel>
  )
}

/** The conversations of the Project, to go on in one of them. */
function Earlier({ projectId }: { projectId: string }) {
  const [listed, setListed] = useState<ListedConversation[]>()
  const current = useChat((chat) => chat.open[projectId])
  useEffect(() => {
    const read = () => void window.higgsflow.conversations(projectId).then(setListed)
    read()
    // An Agent may be done in one of them.
    return window.higgsflow.onChatChange((_, { state }) => { if (state !== 'working') read() })
  }, [projectId])
  return (
    <Panel title="Chat" wide action={<Actions projectId={projectId} />}>
      <h2 className="label">Earlier conversations</h2>
      {listed?.length === 0 && <p className="hint">Nothing was said in this project yet.</p>}
      <div className="conversations">
        {listed?.map(({ id, title, sentAt, state }) => (
          <button key={id} className={id === current ? 'row active' : 'row'} aria-current={id === current} onClick={() => openConversation(projectId, id)}>
            <span className="grow">{title}</span>
            <span className="count">{state === 'working' ? 'Working…' : dayOf(sentAt)}</span>
          </button>
        ))}
      </div>
    </Panel>
  )
}

/** Shows the end of what is scrolled while something is added there, unless the user has scrolled up to read. `of` names what it is the content of. */
function useStayAtEnd(of: unknown, ...content: [unknown, unknown]): ComponentProps<'div'> {
  const box = useRef<HTMLDivElement>(null)
  const seen = useRef({ top: 0, isAtEnd: true })
  const look = () => {
    const { scrollTop: top, scrollHeight, clientHeight } = box.current!
    const isUp = top < seen.current.top
    const isNearEnd = scrollHeight - top - clientHeight < 20
    // It can also be off the end because more came, or because less room is left for it. Then it goes back there.
    seen.current = { top, isAtEnd: isNearEnd || (seen.current.isAtEnd && !isUp) }
  }
  useLayoutEffect(() => { seen.current = { top: 0, isAtEnd: true } }, [of])
  useLayoutEffect(() => {
    const element = box.current!
    const stay = () => {
      look()
      if (seen.current.isAtEnd) element.scrollTop = element.scrollHeight
      seen.current.top = element.scrollTop
    }
    stay()
    const size = new ResizeObserver(stay)
    size.observe(element)
    return () => size.disconnect()
  }, content)
  return { ref: box, onScroll: look }
}

/** In the words of a clock, with the day if it is not today. */
function timeOf(at: number): string {
  const date = new Date(at)
  if (date.toDateString() === new Date().toDateString()) return `at ${date.toLocaleTimeString('en-GB', { timeStyle: 'short' })}`
  return `on ${date.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`
}

/** Short: the time if it was today, else the day. */
function dayOf(at: number): string {
  const [date, now] = [new Date(at), new Date()]
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString('en-GB', { timeStyle: 'short' })
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
}

/** The parts of an answer, with what was done one after another in one list. */
function groupsOf(answer: AnswerPart[]): (string | DonePart[])[] {
  const groups: (string | DonePart[])[] = []
  for (const part of answer) {
    const last = groups.at(-1)
    if (part.kind === 'text') groups.push(part.text)
    else if (Array.isArray(last)) last.push(part)
    else groups.push([part])
  }
  return groups
}

const BECAME = {
  running: { Icon: Ellipsis, words: 'now' }, done: { Icon: Check, words: '' }, failed: { Icon: X, words: 'not done' }, asked: { Icon: CircleHelp, words: 'asked you' },
}

/** Something the Agent did. A press leads to the Nodes it was about, if they are there. */
function Done({ part }: { part: DonePart }) {
  const rows = useCopy((copy) => copy.rows)
  const nodes = useMemo(() => (rows ? nodesOf(idsIn([part.input, { ids: part.made }]), rows) : []), [part, rows])
  const { Icon, words } = BECAME[part.state]
  // It may have worked in more than one Project.
  const projectId = nodes[0]?.projectId
  const ids = nodes.flatMap((node) => (node.projectId === projectId ? node.id : []))
  return (
    <li>
      <button className="row" disabled={projectId === undefined} onClick={() => leadToNodes(projectId!, ids)}>
        <Icon /><span className="grow">{wordsOf(part, nodes.map(({ name }) => name))}</span>{words && <span className="count">{words}</span>}
      </button>
    </li>
  )
}

/** The Nodes that went along with a message. */
function Sent({ nodes }: { nodes: SentNode[] }) {
  const there = useCopy((copy) => copy.rows?.nodes)
  return (
    <ul className="chips" aria-label="Sent with it">
      {nodes.map(({ id, name }) => {
        const node = there?.find((each) => each.id === id)
        return (
          <li key={id}>
            <button className="chip" disabled={!node} title={node ? undefined : 'This node was deleted'} onClick={() => leadToNodes(node!.projectId, [id])}>
              {node && <KindIcon kind={node.kind} />}<span>{name}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function Message({ conversationId, message, isLast }: { conversationId: string; message: ChatMessage; isLast: boolean }) {
  const { id, text, nodes, answer, state, problem, until, startsAnew } = message
  const approvals = useApprovals(useShallow((view) => view.approvals.filter((approval) => approval.message === id)))
  return (
    <article className="message">
      {startsAnew && <p className="hint anew" role="note">Claude Code no longer remembers the messages above. It answers from here on without them.</p>}
      <p className="mine">{text}</p>
      {nodes.length > 0 && <Sent nodes={nodes} />}
      {groupsOf(answer).map((group, index) => (
        typeof group === 'string' ? <Markdown key={index} text={group} /> : <ul key={index} className="doings">{group.map((part) => <Done key={part.id} part={part} />)}</ul>
      ))}
      {approvals.map((approval) => <Asked key={approval.id} approval={approval} />)}
      {state === 'stopped' && <p className="hint">You stopped it.</p>}
      {state === 'interrupted' && <p className="hint">HiggsFlow was closed before the answer was complete.</p>}
      {problem && <p className="note" role="alert">{problem}{until !== null && ` That is ${timeOf(until)}.`}</p>}
      {(state === 'failed' || state === 'interrupted') && isLast && (
        <button className="secondary" onClick={() => void sendAgain(conversationId)}><RotateCcw />Send again</button>
      )}
    </article>
  )
}

/** The selected Nodes, which go along with the next message. One that is taken out is no longer selected on the Board. */
function Selected({ nodes }: { nodes: ReturnType<typeof useSelected> }) {
  const flow = useReactFlow()
  return (
    <ul className="chips" aria-label="Goes along">
      {nodes.map(({ id, name, kind }) => (
        <li key={id} className="chip">
          <KindIcon kind={kind} /><span>{name}</span>
          <button className="icon small" title={`Take out ${name}`} onClick={() => { flow.updateNode(id, { selected: false }) }}><X /></button>
        </li>
      ))}
    </ul>
  )
}

function useSelected() {
  const { nodes } = useProject()
  const ids = useNodesStore(useShallow((flow) => flow.nodes.flatMap(({ id, selected }) => (selected ? id : []))))
  return nodes.filter(({ id }) => ids.includes(id))
}

function Composer({ projectId, conversationId, last }: { projectId: string; conversationId: string | undefined; last: ChatMessage | undefined }) {
  const draft = useChat((chat) => chat.drafts[projectId] ?? '')
  const problem = useChat((chat) => chat.problem)
  const selected = useSelected()
  const send = () => void sendDraft(projectId, selected.map(({ id, name }) => ({ id, name })))
  const working = last?.state === 'working'
  /** The message the user has just stopped. Its program needs a moment to end. */
  const [stopping, setStopping] = useState<string | null>(null)
  const onKeyDown = (event: KeyboardEvent) => {
    // Enter also ends the choice of a character, for example in Japanese. With ⌘ it would generate the selected Node.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!working) send()
  }
  const stop = () => { setStopping(last!.id); void window.higgsflow.stopAgent(conversationId!).then(() => setStopping(null)) }
  return (
    <div className="composer">
      {working && (
        <div className="line">
          <span role="status">{stopping === last.id ? 'Stopping…' : 'Claude Code is working…'}</span>
          <button className="secondary" disabled={stopping === last.id} onClick={stop}><Square />Stop</button>
        </div>
      )}
      {selected.length > 0 && <Selected nodes={selected} />}
      <textarea
        className="field" aria-label="Message" placeholder={working ? 'Write what comes next' : 'Ask Claude Code'}
        value={draft} onChange={(event) => write(projectId, event.target.value)} onKeyDown={onKeyDown}
      />
      <button className="primary" disabled={working || !draft.trim()} onClick={send}>Send</button>
      {problem && <p className="note" role="alert">{problem}</p>}
      {last?.notes.map((note) => <p key={note} className="hint note">{note}</p>)}
      <p className="hint">
        Runs Claude Code, which is installed on your Mac, with your own sign-in. It uses your Claude plan, not your credits. Your
        messages, the names of the nodes you select and what the agent reads on your boards go to Anthropic, pictures too.
      </p>
    </div>
  )
}

const GUIDE = 'https://code.claude.com/docs/en/setup'

function NotInstalled() {
  return (
    <div className="composer">
      <p>The chat runs Claude Code, which was not found on this Mac. To install it, enter this in Terminal:</p>
      <pre><code>curl -fsSL https://claude.ai/install.sh | bash</code></pre>
      <p>Then enter <code>claude</code> and sign in. When you come back, the chat is ready.</p>
      <div className="line">
        <button className="secondary" onClick={() => window.higgsflow.openLink(GUIDE)}>Instructions</button>
        <button className="secondary" onClick={() => useView.setState({ dialog: { type: 'programs' } })}>Choose it yourself</button>
      </div>
      <p className="hint">Everything else in HiggsFlow works without it.</p>
    </div>
  )
}
