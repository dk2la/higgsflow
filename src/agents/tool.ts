import type { ContentBlock } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { checkInput, type Core } from '../core'
import type { ActingAgent } from '../shared/changes'
import type { Looks } from '../shared/looks'

/**
 * What a tool may use. Not what was said in the chat: an Agent that could read or write there could direct another one. Neither
 * what the user decides about Approvals and about stopping an Agent, nor what other Agents wait for. Nor undoing a part, which goes
 * past what the user did since. Nor what the user has on Higgsfield, also made without this app: looking for an unclear Job is for
 * whoever settles it.
 */
export type CoreForAgents = Omit<
  Core,
  | 'conversations' | 'approvals' | 'approve' | 'decline' | 'stopAgent' | 'letAgentContinue' | 'untilStopped' | 'partToUndo' | 'undoPart'
  | 'lookForJobs' | 'pictureOfJob'
>

/** Who calls a tool, and what it works on. */
export interface Call {
  core: CoreForAgents
  /** Named by the secret, not by what the program says about itself. */
  actor: ActingAgent
  /**
   * Aborted when the Agent does not wait for the answer any more, or the user stopped it. One that speaks an older form of the protocol and only calls a
   * call off is not noticed, because no request knows of another. So nothing may wait for long.
   */
  signal: AbortSignal
  /** For one call, whose signal it gets. */
  looks: (signal: AbortSignal) => Looks
}

export interface Tool {
  /** Lower case letters and underscores. */
  name: string
  /** Tells an Agent what the tool does. */
  description: string
  /** JSON Schema. */
  input: Record<string, unknown>
  /** Whether it changes nothing, so that a program need not ask its user first. */
  readOnly: boolean
  /** Gets the input unchecked. Throw a `Refusal` to tell the Agent why not. */
  run(input: unknown, call: Call): Promise<ContentBlock[]>
}

interface Reading<Input extends z.ZodType> {
  name: string
  description: string
  /** An object that refuses unknown fields. Its messages are sentences, its descriptions are for Agents. */
  input: Input
  read(input: z.output<Input>, core: CoreForAgents, call: Call): Promise<unknown>
}

/** An answer in JSON, so that a text on the Board cannot be taken for something the app says. */
export const inJson = (value: unknown): ContentBlock[] => [{ type: 'text', text: JSON.stringify(value) }]

/** A tool that only reads. */
export const defineReading = <Input extends z.ZodType>({ name, description, input, read }: Reading<Input>): Tool => ({
  name, description, readOnly: true,
  input: z.toJSONSchema(input, { io: 'input' }),
  run: async (given, call) => inJson(await read(checkInput({ input }, given), call.core, call)),
})

/** An input for lists that come in parts. */
export const goOnFrom = z.int('Give a whole number to go on from.').min(0, 'There is nothing before 0.').describe('Where to go on, as the answer before said.')

/** Whether each of these words is somewhere in a text, as in the lists of the window. Without words, every text will do. */
export function findsIn(words = ''): (text: string) => boolean {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean)
  return (text) => wanted.every((word) => text.toLowerCase().includes(word))
}
