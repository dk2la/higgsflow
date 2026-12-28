import type { Transaction } from '@electric-sql/pglite'
import { endAnswer, type ChatMessage, type Conversation, type ListedConversation } from '../shared/chat'
import { noteError } from '../shared/errorNotes'
import type { Staging } from './actions/action'
import { existing } from './actions/board'
import { undoableMessages } from './activity'
import { reasonOf, Refusal } from './refusal'

/**
 * The conversations of the chat. They belong to a Project and go with it, but are no part of what is made in it: nothing here is
 * an Action, so they are neither in the Activity nor undone, and not in a Project file. No Agent may read or write them, or one
 * could direct another.
 */
export interface Conversations {
  /** Those of a Project, the one used last first. */
  list(projectId: string): Promise<ListedConversation[]>
  /** With its messages, oldest first. `null` if nothing was said in it yet. */
  read(id: string): Promise<(Conversation & { messages: ChatMessage[] }) | null>
  /**
   * The ids of its messages from which something came that undo can take back and that was not undone. Something may still have been
   * built on it: `partToUndo` says what. Nothing of a message that is still being worked on.
   */
  undoable(id: string): Promise<string[]>
  /**
   * Saves a message as it is now, new or not, and its conversation, which begins with the first one. Never rejects: gives a
   * sentence for the user if it was not saved, else `null`.
   */
  keep(conversation: Conversation, message: ChatMessage): Promise<string | null>
}

const LISTED = `
  SELECT conversations.id, conversations.program, left(split_part(btrim(first.text, E' \\n\\r\\t'), E'\\n', 1), 200) AS title, last.sent_at AS "sentAt", last.state
  FROM conversations
    CROSS JOIN LATERAL (SELECT text FROM messages WHERE conversation_id = conversations.id ORDER BY position LIMIT 1) AS first
    CROSS JOIN LATERAL (SELECT * FROM messages WHERE conversation_id = conversations.id ORDER BY position DESC LIMIT 1) AS last
  WHERE project_id = $1
  ORDER BY last.sent_at DESC, last.position DESC
`

type Rest = Omit<ChatMessage, 'id' | 'sentAt' | 'text' | 'state'>
/** Messages from before Nodes went along have none. */
type Row = Pick<ChatMessage, 'id' | 'sentAt' | 'text' | 'state'> & { rest: Omit<Rest, 'nodes'> & Partial<Rest> }

async function messagesWhere(sql: Transaction, condition: string, values: unknown[]): Promise<ChatMessage[]> {
  const { rows } = await sql.query<Row>(`SELECT id, sent_at AS "sentAt", text, state, rest FROM messages WHERE ${condition} ORDER BY position`, values)
  return rows.map(({ rest, ...message }) => ({ nodes: [], ...message, ...rest }))
}

function restOf(message: ChatMessage): Rest {
  const { id: _, sentAt: _at, text: _text, state: _state, ...rest } = message
  return rest
}

/** Before anybody reads: nothing goes on with an answer after the app was closed or crashed. */
export async function endInterruptedAnswers(sql: Transaction): Promise<void> {
  for (const message of await messagesWhere(sql, `state = 'working'`, [])) {
    endAnswer(message, { state: 'interrupted' })
    await sql.query('UPDATE messages SET state = $2, rest = $3 WHERE id = $1', [message.id, message.state, restOf(message)])
  }
}

export const conversationsIn = ({ read, write, halfDeleted }: Pick<Staging, 'read' | 'write' | 'halfDeleted'>): Conversations => ({
  list: (projectId) => read(async (_, sql) => (await sql.query<ListedConversation>(LISTED, [projectId])).rows),
  read: (id) => read(async (_, sql) => {
    const { rows: [conversation] } = await sql.query<Conversation>(
      'SELECT id, project_id AS "projectId", program, session FROM conversations WHERE id = $1', [id],
    )
    return conversation ? { ...conversation, messages: await messagesWhere(sql, 'conversation_id = $1', [id]) } : null
  }),
  undoable: (id) => read((_, sql) => undoableMessages(sql, id)),
  keep: ({ id, projectId, program, session }, message) => write(async (rows, sql) => {
    await existing(rows, 'projects', projectId)
    const reason = halfDeleted.get(projectId)
    if (reason) throw new Refusal(reason)
    await sql.query(
      `INSERT INTO conversations (id, project_id, program, session) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET program = excluded.program, session = excluded.session`, [id, projectId, program, session],
    )
    await sql.query(
      `INSERT INTO messages (id, conversation_id, sent_at, text, state, rest) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET sent_at = excluded.sent_at, state = excluded.state, rest = excluded.rest`,
      [message.id, id, message.sentAt, message.text, message.state, restOf(message)],
    )
    return null
  }).catch((error: unknown) => {
    if (!(error instanceof Refusal)) noteError('A message of the chat was not saved', error)
    return reasonOf(error)
  }),
})
