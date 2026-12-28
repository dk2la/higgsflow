/** What an error says, whatever was thrown. For the user; `noteError` never writes it down. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
