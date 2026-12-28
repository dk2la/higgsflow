/**
 * What the user and Agents said to each other in the chat. See `conversations.ts`. `sent_at` is in milliseconds. `rest` is all of
 * a message that the database need not look into, so what a message gets later needs no step of its own. It is not `jsonb`,
 * which refuses some characters that a program may write.
 */
export const conversations = `
  CREATE TABLE conversations (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES projects ON DELETE CASCADE,
    program text NOT NULL,
    -- The program's own name for it.
    session text
  );
  CREATE INDEX conversations_of_project ON conversations (project_id);

  CREATE TABLE messages (
    id text PRIMARY KEY,
    conversation_id text NOT NULL REFERENCES conversations ON DELETE CASCADE,
    position bigint GENERATED ALWAYS AS IDENTITY,
    sent_at bigint NOT NULL,
    text text NOT NULL,
    state text NOT NULL,
    rest json NOT NULL
  );
  CREATE INDEX messages_of_conversation ON messages (conversation_id, position);
`
