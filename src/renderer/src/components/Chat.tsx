import { useNodesStore, useReactFlow } from '@xyflow/react'
import { Check, CircleHelp, Ellipsis, History, RotateCcw, Square, SquarePen, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { useShallow } from 'zustand/shallow'
import { CHAT_PROGRAMS, nameInChat, type AnswerPart, type ChatMessage, type ChatProgram, type ListedConversation, type SentNode, type SignIn } from '../../../shared/chat'
import { idsIn, nodesOf, wordsOf, type DonePart } from '../../../shared/chatActions'
import { PROGRAM_NAMES } from '../../../shared/programs'
import { useApprovals } from '../approvals'
import { followChat, newConversation, openConversation, openLast, sendAgain, sendDraft, showConversations, useChat, write } from '../chat'
import { useCopy, useProject } from '../copy'
import { findProgram, usePrograms } from '../programs'
import { timeOf } from '../time'
import { useView } from '../view'
import { endWork, leadToNodes } from '../watching'
import { Asked } from './Approvals'
import { ABOUT } from './chatPrograms'
import { KindIcon } from './kinds'
import { Markdown } from './Markdown'
import { Panel } from './Panel'
import { UndoMessage, useFollowUndoable } from './UndoMessage'

/** The user talks to the Agent of a program that is installed on their Mac, and goes on using the Board meanwhile. If there are several, they choose one. */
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
  useFollowUndoable(id)
  const { program, begun, installed, missing } = useAnswering(id)
  const scroll = useStayAtEnd(id, messages, useApprovals(({ approvals }) => approvals))
  const last = messages?.at(-1)
  return (
    <Panel
      title="Chat" wide action={<Actions projectId={projectId} />} scroll={scroll}
      foot={missing.length > 0
        ? <NotInstalled programs={missing} begun={begun} other={installed[0]} projectId={projectId} />
        : <Composer projectId={projectId} conversationId={id} program={program} last={last} />}
    >
      {messages?.length === 0 && (
        <>
          <p className="hint">
            Ask for a change on this board, for ideas or for a prompt. The nodes you select go along, so you can say “this one”. What the
            agent changes you can undo.
          </p>
          {!begun && installed.length > 1 && <Choice chosen={program} />}
          {missing.length === 0 && ABOUT[program].more && <p className="hint">{ABOUT[program].more}</p>}
        </>
      )}
      {messages?.map((message) => <Message key={message.id} conversationId={id!} program={program} message={message} isLast={message === last} />)}
    </Panel>
  )
}

/** Who answers in this conversation: the program it began with, else the one it would begin with. */
function useAnswering(conversationId: string | undefined) {
  const begunWith = useChat((chat) => (conversationId === undefined ? undefined : chat.begunWith[conversationId]))
  const chosen = useChat((chat) => chat.program)
  const places = usePrograms(useShallow((all) => CHAT_PROGRAMS.map((id) => all[id]?.path)))
  /** Those that are being looked for are neither here nor there. */
  const installed = CHAT_PROGRAMS.filter((_, index) => places[index])
  const absent = CHAT_PROGRAMS.filter((_, index) => places[index] === null)
  const isAnyAbsent = absent.length > 0
  useEffect(() => {
    const look = () => { for (const id of CHAT_PROGRAMS) void findProgram(id) }
    look()
    if (!isAnyAbsent) return
    // The user may just have installed it.
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [isAnyAbsent])
  // One that is still looked for counts as there, or it would change under the user's hands.
  const program = begunWith ?? [chosen, ...CHAT_PROGRAMS].find((id) => id && !absent.includes(id)) ?? CHAT_PROGRAMS[0]
  /** Those of which one is needed to go on. */
  const missing = begunWith ? absent.filter((id) => id === begunWith) : absent.length === CHAT_PROGRAMS.length ? absent : []
  return { program, begun: begunWith !== undefined, installed, missing }
}

/** The program a new conversation begins with. It stays with it, because no other one knows what was said. */
function Choice({ chosen }: { chosen: ChatProgram }) {
  return (
    <div className="tabs" role="group" aria-label="Who answers">
      {CHAT_PROGRAMS.map((id) => (
        <button key={id} aria-pressed={id === chosen} onClick={() => useChat.setState({ program: id })}>{PROGRAM_NAMES[id]}</button>
      ))}
    </div>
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
  const areWithSeveral = new Set(listed?.map(({ program }) => program)).size > 1
  return (
    <Panel title="Chat" wide action={<Actions projectId={projectId} />}>
      <h2 className="label">Earlier conversations</h2>
      {listed?.length === 0 && <p className="hint">Nothing was said in this project yet.</p>}
      <div className="conversations">
        {listed?.map(({ id, program, title, sentAt, state }) => (
          <button key={id} className={id === current ? 'row active' : 'row'} aria-current={id === current} onClick={() => openConversation(projectId, id, program)}>
            <span className="grow">{title}</span>
            {areWithSeveral && <span className="count">{PROGRAM_NAMES[program]}</span>}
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
  'cut off': { Icon: CircleHelp, words: 'cut off, look at the board' },
}

/** Something the Agent did. A press leads to the Nodes it was about, if they are there. */
function Done({ part }: { part: DonePart }) {
  const rows = useCopy((copy) => copy.rows)
  const nodes = useMemo(() => (rows ? nodesOf(idsIn([part.input, { ids: part.made }]), rows) : []), [part, rows])
  const { Icon, words } = BECAME[part.state]
  const more = words || (part.withinBudget && 'within the budget')
  // It may have worked in more than one Project.
  const projectId = nodes[0]?.projectId
  const ids = nodes.flatMap((node) => (node.projectId === projectId ? node.id : []))
  return (
    <li>
      <button className="row" disabled={projectId === undefined} onClick={() => leadToNodes(projectId!, ids)}>
        <Icon /><span className="grow">{wordsOf(part, nodes.map(({ name }) => name))}</span>{more && <span className="count">{more}</span>}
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

function Message({ conversationId, program, message, isLast }: { conversationId: string; program: ChatProgram; message: ChatMessage; isLast: boolean }) {
  const { id, text, nodes, answer, state, problem, until, startsAnew, unknownVersion } = message
  const approvals = useApprovals(useShallow((view) => view.approvals.filter((approval) => approval.message === id)))
  return (
    <article className="message">
      {startsAnew && <p className="hint anew" role="note">{PROGRAM_NAMES[program]} does not remember the messages above. It answers from here on without them.</p>}
      <p className="mine">{text}</p>
      {nodes.length > 0 && <Sent nodes={nodes} />}
      {groupsOf(answer).map((group, index) => (
        typeof group === 'string' ? <Markdown key={index} text={group} /> : <ul key={index} className="doings">{group.map((part) => <Done key={part.id} part={part} />)}</ul>
      ))}
      {approvals.map((approval) => <Asked key={approval.id} approval={approval} />)}
      {state === 'stopped' && <p className="hint">You stopped it.</p>}
      {state === 'interrupted' && <p className="hint">HiggsFlow was closed before the answer was complete.</p>}
      {problem && <p className="note" role="alert">{problem}{until !== null && ` That is ${timeOf(until)}.`}</p>}
      {unknownVersion && isLast && (
        <button className="secondary" onClick={() => void sendAgain(conversationId, true)}>Use {PROGRAM_NAMES[program]} {unknownVersion} all the same</button>
      )}
      {(state === 'failed' || state === 'interrupted') && isLast && (
        <button className="secondary" onClick={() => void sendAgain(conversationId)}><RotateCcw />Send again</button>
      )}
      <UndoMessage message={message} />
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

/** With which sign-in the program answers, once it has said so. The user can change that in Terminal, and comes back from there. */
function useSignIn(program: ChatProgram, isWorking: boolean): SignIn | undefined {
  const [known, setKnown] = useState<SignIn & { program: ChatProgram }>()
  useEffect(() => {
    let isOver = false
    const look = () => void window.higgsflow.signInOf(program).then((signIn) => { if (!isOver) setKnown({ program, ...signIn }) })
    look()
    window.addEventListener('focus', look)
    return () => {
      isOver = true
      window.removeEventListener('focus', look)
    }
  }, [program, isWorking])
  return known?.program === program ? known : undefined
}

/** Who pays, in a sentence that promises a plan only when one pays. */
function costOf({ plan, company }: { plan: string; company: string }, signIn: SignIn | undefined): string {
  if (signIn?.paidBy === 'plan') return `It uses your ${plan}, not your credits.`
  if (signIn?.paidBy === 'use') return `It does not use your ${plan}: ${signIn.through ?? company} charges for each answer. It does not use your credits either.`
  if (signIn) return `HiggsFlow cannot tell whether your ${plan} pays for the answers, or whether each is charged for. It does not use your credits.`
  return 'It does not use your credits.'
}

function Composer({ projectId, conversationId, program, last }: { projectId: string; conversationId: string | undefined; program: ChatProgram; last: ChatMessage | undefined }) {
  const [name, about] = [PROGRAM_NAMES[program], ABOUT[program]]
  const draft = useChat((chat) => chat.drafts[projectId] ?? '')
  const problem = useChat((chat) => chat.problem)
  const selected = useSelected()
  const send = () => void sendDraft(projectId, program, selected.map(({ id, name }) => ({ id, name })))
  const working = last?.state === 'working'
  const signIn = useSignIn(program, working)
  /** The message the user has just stopped. Its program needs a moment to end. */
  const [stopping, setStopping] = useState<string | null>(null)
  const onKeyDown = (event: KeyboardEvent) => {
    // Enter also ends the choice of a character, for example in Japanese. With ⌘ it would generate the selected Node.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!working) send()
  }
  const stop = async () => {
    setStopping(last!.id)
    await window.higgsflow.stopAgent(conversationId!)
    setStopping(null)
    // In another conversation it is back with the next thing it asks for.
    endWork(nameInChat(program))
  }
  return (
    <div className="composer">
      {working && (
        <div className="line">
          <span role="status">{stopping === last.id ? 'Stopping…' : `${name} is working…`}</span>
          <button className="secondary" disabled={stopping === last.id} onClick={() => void stop()}><Square />Stop</button>
        </div>
      )}
      {selected.length > 0 && <Selected nodes={selected} />}
      <textarea
        className="field" aria-label="Message" placeholder={working ? 'Write what comes next' : `Ask ${name}`}
        value={draft} onChange={(event) => write(projectId, event.target.value)} onKeyDown={onKeyDown}
      />
      <button className="primary" disabled={working || !draft.trim()} onClick={send}>Send</button>
      {problem && <p className="note" role="alert">{problem}</p>}
      {last?.notes.map((note) => <p key={note} className="hint note">{note}</p>)}
      <p className="hint">
        Runs {name}, which is installed on your Mac, with your own sign-in. {costOf(about, signIn)} Your messages, the
        names of this project and of the nodes you select, and what the agent reads on your boards go
        to {signIn?.through ?? about.company}, also pictures, frames of videos and views of 3D models.
      </p>
    </div>
  )
}

/** How to get one of these. If the conversation has begun, only that one can go on with it, and `other` could begin another. */
function NotInstalled({ programs, begun, other, projectId }: { programs: ChatProgram[]; begun: boolean; other: ChatProgram | undefined; projectId: string }) {
  const names = programs.map((id) => PROGRAM_NAMES[id])
  return (
    <div className="composer">
      <p>
        {begun ? `This conversation is with ${names.join()}, which was not found on this Mac.` : `The chat runs ${names.join(' or ')}, which ${names.length > 1 ? 'were' : 'was'} not found on this Mac.`}
        {' '}To install {names.length > 1 ? 'one of them, enter its line' : 'it, enter this'} in Terminal:
      </p>
      {programs.map((id) => (
        <div key={id} className="install">
          <div className="line">{PROGRAM_NAMES[id]}<button className="secondary" onClick={() => window.higgsflow.openLink(ABOUT[id].guide)}>Instructions</button></div>
          <pre><code>{ABOUT[id].install}</code></pre>
        </div>
      ))}
      <p>
        Then enter {programs.map((id, index) => <span key={id}>{index > 0 && ' or '}<code>{ABOUT[id].command}</code></span>)} and sign in. When
        you come back, the chat is ready.
      </p>
      <div className="line">
        <button className="secondary" onClick={() => useView.setState({ dialog: { type: 'programs' } })}>Choose it yourself</button>
        {begun && other && <button className="secondary" onClick={() => newConversation(projectId)}>New conversation with {PROGRAM_NAMES[other]}</button>}
      </div>
      <p className="hint">Everything else in HiggsFlow works without it.</p>
    </div>
  )
}
