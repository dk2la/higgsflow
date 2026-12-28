# HiggsFlow: plan

Steps 2 to 7 are built **in parallel**. Their numbers are names, not an order. No step waits for another one to be
finished, released or tried by the user, who tries whatever is ready.

| Step | Specification | Status | Can start now | Joins with |
|---|---|---|---|---|
| 0. Clickable prototype | | done, the user likes it | | |
| 1. Projects that last | #75 | built | | |
| 2. Agents | #92 | open | everything, with fake Credits | 3 for real Credits |
| 3. Real images | #93 | open | everything | |
| 4. Real video: with 2 and 3, version 1 is done | #94 | open | playing, saving frames, Ports, adding files | 3 for generating, upscaling and backgrounds; 2 for Approvals |
| 5. Chat in the app | #95 | open | running the Agent, the panel, conversations | 2 for the server, Approvals and undoing a part |
| 6. Audio and 3D | #96 | open | voices, the sound player, the 3D viewer, Blender | 3 for generating; 4 shares the player |
| 7. An app to install | #97 | open | packaging, signing, updates, the app test in CI | 3 for signing in to Higgsfield |

How parallel work fits together:

- "Joins with" holds back only the part it names. Until the other side is merged, build against a stand-in for it.
- What two steps share is agreed and merged first, as a small pull request of its own: how the core asks for prices and Jobs
  (3), how a secret for an Agent is made (2), and the player (4).
- Each step has its own branches and merges into `develop` in small pull requests, as soon as each is green. Changes of the
  database are numbered in the order they are merged.
- "Check first" holds back only what depends on the answer. The rest of the step goes on.
- Only the user can give the OK for commands that spend Credits. While that is awaited, everything else goes on.

## 0. Clickable prototype

The Board, Ports, passed-down text, Keep and Trash, Assets and Model groups, with fake Results and
credits. Models, their settings and rules are real, read from the CLI.

**Answer:** yes, after a second round that added the model list, Assets straight into Ports, visible prompts
and shortcuts.

## 1. Projects that last

- PGlite in the main process holds Projects, Nodes, Links, Runs, Results and Model groups.
- Media are normal files in `~/HiggsFlow/<project>/`. The app shows them through its own protocol, and
  "Show in Finder" opens them.
- Everything that changes a Project or a Model group becomes an Action in the main process, recorded with who did it. The
  Board, shortcuts and `⌘K` call Actions and follow the changes that come back (ADR 0007).
- Undo and redo of Actions; delete a Project (to the system Trash).
- Export and import a Project as one file, since copying its folder does not copy the Board.
- **Check first:** kill the app in the middle of writes, 50 times, and reopen the database. If it does not
  survive, reconsider ADR 0006 before building on it. **Answer:** it survives, with the care described in ADR 0006.
  The crash test is now part of the repository.

**Done when** a Project survives a crash, moves to another folder through export, and every change on the Board
can be undone.

## 2. Agents

Results are still fake, so an Agent can practise without spending anything.

- The app's own MCP server, on this computer only and protected by a secret. A "Connect an agent" screen gives
  the line to paste for Claude Code and Codex.
- Every Action as a tool, plus reading: the Board, Models, prices, pictures. A test compares the two lists.
- Seeing it work: live changes, the Agent's name on the Node it works on, the Activity panel, Stop, and undo
  of what an Agent did.
- Approval for Credits, and a Budget per Project.
- **Check first:** which MCP transports Claude Code and Codex support now, and how long each lets a tool wait.
  An Approval may take the user minutes, so a request may have to return at once and be asked about later.
  **Answer:** both use Streamable HTTP, in different revisions of the protocol. The official library serves both at one address
  without sessions. What is shown to the user sets the time a tool may wait to two minutes; Claude Code would otherwise give
  up after one. So a request returns at once with an id, and waiting for its end takes up to 45 seconds at a time.

**Done when** Claude Code and Codex each build a scenario, two characters and a scene from one request, while the
user watches, approves the fake Credits, and undoes a part of it.

## 3. Real images

- `src/main/higgsfield.ts` gains `generate cost`, `create`, `get` and `upload`.
- Approvals and Budgets now count real Credits.
- The button shows the real credits. A price is asked for only after a short pause in typing.
- A Run is written to the database before it is sent. After a restart, Jobs that Higgsfield accepted are picked up
  again. **A create that ended without an answer is never repeated by itself**, because it may have been
  charged: the app looks for it in `generate list` and asks.
- Results are downloaded at once, because it is unknown how long Higgsfield keeps them.
- Clear messages for: signed out, no workspace, not enough credits, refused content, no network.

**Check first, with the user's OK for each paid call:** one cheap image, end to end. What does `create`
return, how do uploads look to `cost`, how many Jobs may run at once, do "unlimited" plan generations apply?

**Done when** two characters are generated, kept, and reused in a third image.

## 4. Real video

- Video Nodes with first frame, last frame and references from Assets.
- Playback on the Node and in the large view; save a frame of a video as an image Asset.
- Upscale and background removal as buttons on a Result, not Nodes.

**Done when** the version 1 goal in [DESIGN.md](DESIGN.md) is met.

## 5. Chat in the app

- A panel to talk to an Agent without leaving the Board. It runs the Claude Code or Codex already installed,
  with the user's own sign-in, connected to the MCP server from step 2.
- The selected Nodes go along with the message, so that "make this one darker" works.
- **Check first:** what Anthropic and OpenAI allow for apps that run on a person's subscription, now and if
  HiggsFlow is sold.

**Done when** the request from step 2 works from inside the app.

## 6. Audio and 3D

- Audio: voices from `voices list`, music, sounds, a player.
- 3D: a viewer to turn the model, and "Open in Blender" for formats Blender reads.

## 7. An app to install

- A signed `.app` with an icon and updates; an app test in CI on macOS.
- First start: find the CLI, or explain how to install it and sign in.
- **Check first:** that the database opens from the packed app, and which builder and updater fit the present Electron version.
  **Answer:** it opens from inside the app's archive, so nothing has to lie beside it. The app is packed with
  `@electron/packager`, which Electron's own team keeps up with each version. The app finds and downloads updates itself, and the updater
  that is part of Electron compares the signature and replaces the app.

## Later

- **Paying through the API**, chosen per Project or Node, never switched to silently. Look at Higgsfield's
  JavaScript library then; there is no complete official list of API models a program can read.
- Joining scenes into one clip.
- Selling it. Ask Higgsfield for written permission first: their terms forbid products that compete with
  the service, and they have a node board of their own, Canvas. The name may also be too close to theirs.
