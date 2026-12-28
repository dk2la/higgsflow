import { Undo2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { ChatMessage } from '../../../shared/chat'
import { undoMessage } from '../actions/undo'
import { useProject } from '../copy'
import { close, Modal } from './Modal'
import { WhatWouldHappen } from './UndoPart'

/** The messages of the open conversation from which something came that can be undone. */
const useUndoable = create<{ messages: string[] }>(() => ({ messages: [] }))

/** Changes that come close together are looked at once. */
const PAUSE_MS = 100

function followUndoable(conversationId: string): () => void {
  let isFollowing = true
  let timer: ReturnType<typeof setTimeout> | undefined
  const read = () => void window.higgsflow.undoableMessages(conversationId).then((messages) => { if (isFollowing) useUndoable.setState({ messages }) })
  const readSoon = () => { timer ??= setTimeout(() => { timer = undefined; read() }, PAUSE_MS) }
  const stopChanges = window.higgsflow.onChange(({ steps, written }) => {
    // Something was done, undone or redone, by anybody, or a Project is gone.
    if (steps || written.some(({ table }) => table === 'projects')) readSoon()
  })
  // Nothing is offered until the Agent is done with a message.
  const stopChat = window.higgsflow.onChatChange((id, { state }) => { if (id === conversationId && state !== 'working') readSoon() })
  read()
  return () => {
    isFollowing = false
    clearTimeout(timer)
    stopChanges()
    stopChat()
    useUndoable.setState({ messages: [] })
  }
}

/** Keeps up to date what `UndoMessage` offers in this conversation. */
export const useFollowUndoable = (conversationId: string | undefined): void =>
  useEffect(() => (conversationId === undefined ? undefined : followUndoable(conversationId)), [conversationId])

/** Takes back everything that came from a message. It is not there while the Agent works on it, or when there is nothing to undo. */
export function UndoMessage({ message: { id, state } }: { message: ChatMessage }) {
  const isUndoable = useUndoable(({ messages }) => messages.includes(id))
  const [isUndoing, setIsUndoing] = useState(false)
  if (!isUndoable || state === 'working') return null
  const undo = async () => {
    setIsUndoing(true)
    await undoMessage(id)
    setIsUndoing(false)
  }
  return (
    <button className="secondary" disabled={isUndoing} title="Take back everything the agent changed for this message. What was generated stays." onClick={() => void undo()}>
      <Undo2 />Undo changes
    </button>
  )
}

/** Shows first what cannot be undone and what is in other Projects. */
export function UndoMessageDialog({ message }: { message: string }) {
  const { id } = useProject()
  return (
    <Modal label="Undo a message">
      <header>Undo what the agent changed for this message<button className="icon" title="Close" onClick={close}><X /></button></header>
      <WhatWouldHappen
        part={{ message }} hereId={id}
        rest="Everything else stays as it is, also what was generated, whether you approved it or your budget covered it."
      />
    </Modal>
  )
}
