# HiggsFlow: plan

Each step ends with something to try. A step starts only after the one before it was tried by the user.

| Step | Status |
|---|---|
| 0. Clickable prototype | built, waiting for the user's verdict |
| 1. Projects that last | |
| 2. Real images | |
| 3. Real video: version 1 is done | |
| 4. Audio and 3D | |
| 5. An app to install | |

## 0. Clickable prototype

The Board, Ports, passed-down text, Keep and Trash, Assets and Model groups, with fake Results and
credits. Models, their settings and rules are real, read from the CLI.

**Question to answer:** is it comfortable? Make a small idea of your own on it, not the example.

## 1. Projects that last

- PGlite in the main process holds Projects, Nodes, Links, Runs, Results and Model groups.
- Media are normal files in `~/HiggsFlow/<project>/`. The app shows them through its own protocol, and
  "Show in Finder" opens them.
- Undo and redo; duplicate a Node; delete a Project (to the system Trash).
- Export and import a Project as one file, since copying its folder does not copy the Board.
- **Check first:** kill the app in the middle of writes, 50 times, and reopen the database. If it does not
  survive, reconsider ADR 0006 before building on it.

**Done when** a Project survives a crash and moves to another folder through export.

## 2. Real images

- `src/main/higgsfield.ts` gains `generate cost`, `create`, `get` and `upload`.
- The button shows the real credits. A price is asked for only after a short pause in typing.
- A Run is written to the database before it is sent. After a restart, unfinished Jobs are picked up
  again. **A create that ended without an answer is never repeated by itself**, because it may have been
  charged: the app looks for it in `generate list` and asks.
- Results are downloaded at once, because it is unknown how long Higgsfield keeps them.
- Clear messages for: signed out, no workspace, not enough credits, refused content, no network.

**Check first, with the user's OK for each paid call:** one cheap image, end to end. What does `create`
return, how do uploads look to `cost`, how many Jobs may run at once, do "unlimited" plan generations apply?

**Done when** two characters are generated, kept, and reused in a third image.

## 3. Real video

- Video Nodes with first frame, last frame and references from Assets.
- Playback on the Node and in the large view; save a frame of a video as an image Asset.
- Upscale and background removal as buttons on a Result, not Nodes.

**Done when** the version 1 goal in [DESIGN.md](DESIGN.md) is met.

## 4. Audio and 3D

- Audio: voices from `voices list`, music, sounds, a player.
- 3D: a viewer to turn the model, and "Open in Blender" for formats Blender reads.

## 5. An app to install

- A signed `.app` with an icon and updates; an app test in CI on macOS.
- First start: find the CLI, or explain how to install it and sign in.

## Later

- **Paying through the API**, chosen per Project or Node, never switched to silently. Look at Higgsfield's
  JavaScript library then; there is no complete official list of API models a program can read.
- Joining scenes into one clip.
- Agents working on the same Board through MCP.
- Selling it. Ask Higgsfield for written permission first: their terms forbid products that compete with
  the service, and they have a node board of their own, Canvas. The name may also be too close to theirs.
