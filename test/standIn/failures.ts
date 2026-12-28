import type { Answer } from '.'

/**
 * How the real CLI fails, word for word (1.2.5, 2026-12-28), without anything about an account. For `cli.answer()`.
 * The exit code tells roughly why: 2 signed out, 3 refused by the server or no network, 4 refused by the CLI itself.
 */
export const signedOut: Answer = { exit: 2, stderr: 'Error: Not authenticated.\nHint: Run: higgsfield auth login\n' }
export const noNetwork: Answer = { exit: 3, stderr: 'Error: Higgsfield API request failed.\n' }
export const noWorkspace: Answer = { exit: 4, stderr: 'Error: No workspace selected.\nHint: Run: higgsfield workspace set <workspace_id>\n' }
export const unknownModel: Answer = { exit: 4, stderr: 'Error: No model with job_type "no_such_model".\n' }
