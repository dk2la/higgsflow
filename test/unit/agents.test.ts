import { describe, expect, it } from 'vitest'
import { lastSeen, toPaste } from '../../src/shared/agents'

const ADDRESS = 'http://127.0.0.1:43569/mcp'
const SECRET = 'a-Secret_1'

describe('what the user pastes into the program of an Agent', () => {
  // Tried with Claude Code 2.1.358. `claude mcp add` could not set the time limit.
  it('is one command for Claude Code', () => {
    expect(toPaste('Claude Code', ADDRESS, SECRET)).toEqual([{
      label: 'Command',
      text: 'claude mcp add-json --scope user higgsflow \'{"type":"http","url":"http://127.0.0.1:43569/mcp","headers":{"Authorization":"Bearer a-Secret_1"},"timeout":120000}\'',
    }])
  })

  it('is a part of the settings file for Codex', () => {
    expect(toPaste('Codex', ADDRESS, SECRET)).toEqual([{
      label: 'Settings',
      text: [
        '[mcp_servers.higgsflow]',
        'url = "http://127.0.0.1:43569/mcp"',
        'http_headers = { Authorization = "Bearer a-Secret_1" }',
        'startup_timeout_sec = 30',
        'tool_timeout_sec = 120',
      ].join('\n'),
    }])
  })

  it('is the address and the header for any other program', () => {
    expect(toPaste('Another program', ADDRESS, SECRET)).toEqual([
      { label: 'Address', text: 'http://127.0.0.1:43569/mcp' },
      { label: 'Authorization header', text: 'Bearer a-Secret_1' },
    ])
  })
})

describe('when an Agent was last active', () => {
  const now = new Date(2026, 11, 28, 12, 0).getTime()
  const MINUTE = 60_000
  it.each([
    ['not used yet', null],
    ['active just now', now],
    ['active just now', now - 59_000],
    // The clock of the Mac was set back.
    ['active just now', now + 5 * MINUTE],
    ['active 1 min ago', now - MINUTE],
    ['active 59 min ago', now - 59 * MINUTE],
    ['active 1 h ago', now - 60 * MINUTE],
    ['active 23 h ago', now - 23 * 60 * MINUTE],
    ['active on 27 December 2026', now - 24 * 60 * MINUTE],
    ['active on 3 July 2026', new Date(2026, 6, 3, 9, 0).getTime()],
  ])('is shown as "%s"', (shown, at) => expect(lastSeen(at, now)).toBe(shown))
})
