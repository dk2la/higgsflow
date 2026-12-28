import type { ChatProgram } from '../../../shared/chat'

/** What the user has to know of a program before they talk to it, or to get it. */
interface About {
  /** Whose limits an answer counts towards, if the user is signed in with it. */
  plan: string
  /** Who gets what is said. */
  company: string
  /** What HiggsFlow cannot keep it from, or what else is different from the others. Only what is known. */
  more?: string
  /** The line that installs it, and the word that starts it, both for Terminal. */
  install: string
  command: string
  guide: string
}

export const ABOUT: Record<ChatProgram, About> = {
  claude: {
    plan: 'Claude plan', company: 'Anthropic',
    install: 'curl -fsSL https://claude.ai/install.sh | bash', command: 'claude', guide: 'https://code.claude.com/docs/en/setup',
  },
  codex: {
    plan: 'ChatGPT plan', company: 'OpenAI',
    more: 'HiggsFlow switches off what Codex could do by itself on your Mac. But Codex does not say which tools it has, so HiggsFlow '
      + 'notices one of its own only when it is used, and stops it then. Codex also always reads your own instructions for it, the file '
      + 'AGENTS.md in its folder, and sends them to OpenAI.',
    install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', command: 'codex', guide: 'https://developers.openai.com/codex/cli',
  },
}
