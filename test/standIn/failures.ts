import type { Answer } from '.'

/**
 * How the real CLI fails, word for word (1.2.5, 2026-12-28), without anything about an account. For `cli.answer()`.
 * The exit code tells roughly why: 2 signed out, 3 refused by the server or no network, 4 refused by the CLI itself.
 */
export const signedOut: Answer = { exit: 2, stderr: 'Error: Not authenticated.\nHint: Run: higgsfield auth login\n' }
/** `workspace`, `account`, `voices` and `generate list` say this instead, in the words of a missing network. */
export const signedOutElsewhere: Answer = { exit: 2, stderr: 'Error: higgsfield: request failed (no response received)\nHint: Run: higgsfield auth login\n' }
export const noNetwork: Answer = { exit: 3, stderr: 'Error: Higgsfield API request failed.\n' }
/** `workspace` and `generate get` say this instead. */
export const noNetworkElsewhere: Answer = { exit: 3, stderr: 'Error: request failed (no response received)\n' }
export const serverBroken: Answer = { exit: 3, stderr: 'Error: Higgsfield API error (HTTP 500). request failed with status 500 Internal Server Error\n' }
export const noWorkspace: Answer = { exit: 4, stderr: 'Error: No workspace selected.\nHint: Run: higgsfield workspace set <workspace_id>\n' }
export const workspaceGone: Answer = { exit: 4, stderr: 'Error: Selected workspace was not found or is not available to your account.\nHint: Run: higgsfield workspace set <workspace_id>\n' }
/** Seen from `generate cost` for an id that belongs to no file: "Video input", "Audio input" and "Asset". */
export const unknownFile = (what: string): Answer => ({ exit: 3, stderr: `Error: ${what} not found\n` })
/** Any other answer of the server that is an error. Seen for 500. */
export const refusedWith = (status: number, words: string): Answer =>
  ({ exit: 3, stderr: `Error: Higgsfield API error (HTTP ${status}). request failed with status ${status} ${words}\n` })
/** The server checks what the CLI does not know. */
export const outOfRange: Answer = { exit: 3, stderr: 'Error: duration: Input should be less than or equal to 15\n' }
export const unknownModel: Answer = { exit: 4, stderr: 'Error: No model with job_type "no_such_model".\n' }
/** Put together from sentences in the program. Nobody has seen it, and the exit code is a guess. */
export const versionTooOld: Answer = {
  exit: 1,
  stderr: 'Error: This Higgsfield CLI version is below the minimum supported version.\nRequired: 1.4.0 or newer\nUpdate now with: brew upgrade higgsfield\n',
}
