/** What an Agent said and did, in the order it came. The text is Markdown. A program wrote it, so nothing in it is trusted. */
export type AnswerPart =
  | { kind: 'text'; text: string }
  | { kind: 'action'; id: string; name: string; input: unknown; state: 'running' | 'done' | 'failed' }

/** One message of the user, with the answer to it. */
export interface ChatMessage {
  id: string
  text: string
  answer: AnswerPart[]
  state: 'working' | 'done' | 'stopped' | 'failed'
  /** Why it failed and what the user can do. */
  problem: string | null
  /** When the limit of the user's plan ends, if that is why it failed and the time is known. */
  until: number | null
  /** What the user should know about the program that answers. */
  notes: string[]
}
