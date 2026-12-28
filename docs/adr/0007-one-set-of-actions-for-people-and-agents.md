# People and agents use the same Actions

The app has to be fully usable by the user's own agents, such as Claude Code and Codex. Everything that can be changed in the app, Projects and Model groups alike, is therefore one named Action with checked inputs, run in the main process next to the database. Buttons, shortcuts, the command menu and the MCP server only call Actions. A separate set of functions for agents was rejected: it would cover less than the interface and drift away from it.

The MCP server runs inside the app and listens only on this computer, with a secret for each agent, which the user gives to it once. Agents therefore work only while the app is open, which is also when the user can watch them. A single secret for all was rejected: the Activity could not tell the agents apart, and nobody could be shut out without disturbing the rest.

Sending a message in the chat is not an Action, because it changes nothing in a Project. Agents can neither read conversations nor write messages: one Agent could otherwise direct another, past the user. The core therefore keeps conversations apart from everything Actions write, and hands them to the window only.

Consequences: the Board must follow changes it did not make itself; Undo belongs to Actions, not to the screen, and works from the rows each one wrote, so a new Action can be undone without code of its own unless it says that it cannot; and Generate is an Action too, so the main process, not the button or the agent, decides whether an agent may spend Credits.
