import { History, RotateCcw, Square, SquarePen } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import type { ChatMessage, ListedConversation } from '../../../shared/chat'
import { followChat, newConversation, openConversation, openLast, sendAgain, sendDraft, showConversations, useChat, write } from '../chat'
import { useProject } from '../copy'
import { findProgram, usePrograms } from '../programs'
import { useView } from '../view'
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
  const scroll = useStayAtEnd(messages, id)
  const last = messages?.at(-1)
  return (
    <Panel
      title="Chat" wide action={<Actions projectId={projectId} />} scroll={scroll}
      foot={missing ? <NotInstalled /> : <Composer projectId={projectId} conversationId={id} last={last} />}
    >
      {messages?.length === 0 && <p className="hint">Ask for ideas, for a prompt or for a second opinion. The agent cannot see or change the board yet.</p>}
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
function useStayAtEnd(content: unknown, of: unknown): ComponentProps<'div'> {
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
  }, [content])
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

function Message({ conversationId, message, isLast }: { conversationId: string; message: ChatMessage; isLast: boolean }) {
  const { text, answer, state, problem, until, startsAnew } = message
  return (
    <article className="message">
      {startsAnew && <p className="hint anew" role="note">Claude Code no longer remembers the messages above. It answers from here on without them.</p>}
      <p className="mine">{text}</p>
      {answer.map((part, index) => part.kind === 'text' && <Markdown key={index} text={part.text} />)}
      {state === 'stopped' && <p className="hint">You stopped it.</p>}
      {state === 'interrupted' && <p className="hint">HiggsFlow was closed before the answer was complete.</p>}
      {problem && <p className="note" role="alert">{problem}{until !== null && ` That is ${timeOf(until)}.`}</p>}
      {(state === 'failed' || state === 'interrupted') && isLast && (
        <button className="secondary" onClick={() => void sendAgain(conversationId)}><RotateCcw />Send again</button>
      )}
    </article>
  )
}

function Composer({ projectId, conversationId, last }: { projectId: string; conversationId: string | undefined; last: ChatMessage | undefined }) {
  const draft = useChat((chat) => chat.drafts[projectId] ?? '')
  const problem = useChat((chat) => chat.problem)
  const working = last?.state === 'working'
  /** The message the user has just stopped. Its program needs a moment to end. */
  const [stopping, setStopping] = useState<string | null>(null)
  const onKeyDown = (event: KeyboardEvent) => {
    // Enter also ends the choice of a character, for example in Japanese. With ⌘ it would generate the selected Node.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!working) void sendDraft(projectId)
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
      <textarea
        className="field" aria-label="Message" placeholder={working ? 'Write what comes next' : 'Ask Claude Code'}
        value={draft} onChange={(event) => write(projectId, event.target.value)} onKeyDown={onKeyDown}
      />
      <button className="primary" disabled={working || !draft.trim()} onClick={() => void sendDraft(projectId)}>Send</button>
      {problem && <p className="note" role="alert">{problem}</p>}
      {last?.notes.map((note) => <p key={note} className="hint note">{note}</p>)}
      <p className="hint">
        Runs Claude Code, which is installed on your Mac, with your own sign-in. It uses your Claude plan, not your credits. Your
        messages go to Anthropic, and nothing else from HiggsFlow.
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
