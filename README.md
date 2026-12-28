# HiggsFlow

A calm desktop board for generating with [Higgsfield](https://higgsfield.ai): link texts, images,
videos, sounds and 3D models, and reuse what you like. Unofficial, not affiliated with Higgsfield.

**Status: early version. Pictures, videos, speech, music, sounds and 3D models are real, and take the credits of your Higgsfield plan.**
The button shows how many before you press it. They are made from texts and from other files, which are uploaded to Higgsfield
only once you press it. It needs Higgsfield's CLI, installed and signed in; without it a few sample models are shown. Projects and
Model groups are saved in a database on this Mac, with automatic backups, and their pictures and other media are normal files in
`~/HiggsFlow`. The chat is real: it uses your Claude or ChatGPT plan, or your API key.

## Install it

For Macs with Apple silicon (M1 or newer) and macOS 13 or newer. Versions after 0.2.0 have a disk image, `HiggsFlow-…-apple-silicon.dmg`,
in the [latest release](https://github.com/dk2la/higgsflow/releases/latest). Open it and drag HiggsFlow to Applications.
From then on the app tells you about newer versions, and installs one when you agree.

## Run it from its source

Needs macOS and Node.js 22.12 or newer.

```sh
npm install
npm start
```

The installed app shows the same projects as `npm start`. `npm run pack` makes an app from the source, in `dist/HiggsFlow-darwin-arm64`.
Neither updates itself.

## Connect Higgsfield

To generate, HiggsFlow needs [Higgsfield's CLI](https://github.com/higgsfield-ai/cli) and a subscription at Higgsfield. The
first start leads you through installing the CLI, signing in and choosing a workspace. You can skip that and look at the example
project first. Generate leads you back to it, and so does "Set up Higgsfield" in `⌘K` or under Help.

HiggsFlow finds the CLI by itself, however it was installed. If it does not, press `⌘K`, open "Installed programs" and choose it.
The top of the window says when you are signed out or something else is wrong with Higgsfield. Press that to see what to do.

## Use it

- **Add a node** with the bar at the bottom, or double-click the board.
- **Link** by dragging from the dot on a node's right side to a dot of the same colour, or drop it on
  empty space to add the next node.
- **Linked text comes first**, then what you type in the node. "Show the full prompt" shows exactly what is sent.
- **The Generate button** shows the credits all variants take, and the top of the window what is left in your workspace.
- **Keep** a result (✓) to make it an asset. Only assets pass through links.
- **Click a result** to see it large, with the prompt, model, settings and credits it was made with. `↑` and `↓` go through the
  variants of its node.
- **Choose a voice** by its name on a node whose model speaks. Voices you cloned on Higgsfield are in the same list.
- **Play a video** on its node or in the large view, where you can also go frame by frame, loop it and switch the sound off.
- **Play a sound** in the same way. Its node shows its shape and length, and in the large view a click on the shape jumps there.
- **Save a frame** of a video in the large view: the one you see, or the last one with a single press. The picture is an asset
  right away, for example for the "first frame" of the next clip.
- **Upscale a picture or video, or remove its background,** with the button on the result or in the large view. You see the credits
  first, and the new result appears beside the original.
- **Turn a 3D model** in the large view: drag to turn, `⇧` drag to move, scroll to zoom. **Save view** makes a picture of what
  you see, to use as a frame or reference.
- **Use any picture, video, sound or 3D model without a link:** press **+** beside an input such as "first frame", or drag a
  result or a file onto it.
- **Undo** takes back changes on the open project, also after a restart. `⌘K` names the next one. While Model groups is
  open, it covers them too.
- **Show in Finder** opens the folder with the file of a result, or of the whole project.
- **Open in Blender** imports a 3D model into a new scene, if [Blender](https://www.blender.org/download/) 3.6 or newer is on your Mac.
  The file of the result stays as it is.
- **Move a project to another Mac:** "Export project" at the top saves it with everything in it as one file, and "Import project"
  beside the list of projects adds the project from such a file. With the app, a double-click on the file in Finder does the same.
- **Delete a project** with "Delete project" at the top. Its folder goes to the Mac's Trash with an export inside: to bring the
  project back, use "Import project" with that file before the Trash is emptied. What was said in its chat does not come back.
- **If something goes wrong**, "Show error notes in Finder" in `⌘K` or under Help shows a file that you can send to somebody. It says
  what failed and where, without your prompts, names or secrets. HiggsFlow does not send it to anybody.
- **Get a newer version** when the sidebar says that there is one: press it, read what is new and choose "Download and install".
  It takes the place of the old one when you quit. "Version and updates" in `⌘K` or under Help shows your version, looks now, and
  switches off that HiggsFlow asks GitHub once a day.
- **Choose favourite models** under Model groups → Choose models.
- **Ask an agent** in the chat beside the board, for a change on the board, for ideas or for a prompt. Select nodes first and say
  "this one". You are asked before it generates. "Undo changes" below an answer takes back all it changed for that message. It runs the
  [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://developers.openai.com/codex/cli) on your Mac with your own
  sign-in. That is your Claude or ChatGPT plan, or an API key if you use one, and the chat says which. If you have both programs,
  choose one when you start a conversation. What you said stays with the project: go on where you were, start a new conversation, or
  go back to an earlier one, at the top of the chat.
- **Connect an agent** such as Claude Code or Codex with "Connect an agent" in the sidebar, and paste what it shows. While
  HiggsFlow is open, the agent can then read your projects and boards and change them as you can, find models, voices and prices, and
  look at your pictures, videos and 3D models. What it does appears at once, with its name on the nodes it changes, and you can
  undo it. Before it spends credits or deletes a project, HiggsFlow asks you: approve it, or decline and say why.
- **Give a project a budget** to let agents generate without asking you each time: "Budget for agents" in `⌘K`, or from a question of
  an agent. What is left stands at the top, where you can change or end it at any time.
- **Watch an agent:** while one works, its name is at the top of the board. Your view stays where it is, unless you press "Follow";
  moving the board ends that.
- **Stop an agent** with "Stop" next to its name there, or under "Connect an agent". Nothing more of it happens until you press "Let
  it continue". What it already generates still arrives, because it is paid for.
- **Activity** in the sidebar lists every change with who made it and when. Press one to see its nodes. The arrow on it undoes just
  that change, or everything an agent did from there on, and leaves what came later. It first shows what cannot be undone, and why.

| Keys | |
|---|---|
| `⌘K`, `?` | every command, every shortcut |
| `T` `I` `V` `A` `3` | add a text, image, video, audio or 3D node at the mouse |
| `⇧T` `⇧I` `⇧V` `⇧A` | the same, linked from the selected node |
| `↵`, `Esc` | edit the node's text, leave the text |
| `⌘↵` | generate |
| `K`, `X` | keep or trash the outlined result |
| `M`, `⌘D`, `⌫` | choose the model, duplicate, delete |
| `⌘Z`, `⇧⌘Z` | undo, redo; in a text field, your typing |
| `F`, `G` then `A` / `T` / `M` / `Y` / `C` | whole board, open Assets / Trash / Model groups / Activity / Chat |
| `G` then `N` | start a new conversation in the chat |
| `↵`, `⇧↵` | in the chat: send the message, start a new line |
| **In the large view** | |
| `Space`, `←` `→` | play or pause, one second back or on |
| `,` `.`, `Home` `End` | previous or next frame, first or last frame |
| `L`, `M` | loop, sound |
| `S`, `⇧S` | save the frame you see, or the last one, as a picture |
| `↑` `↓` | previous or next variant |
| `←` `→`, `+` `-` | turn a 3D model, zoom |
| `Home`, `C`, `S` | the whole 3D model, its colours, save the view |

## Documents

- [Design](docs/DESIGN.md), [plan](docs/PLAN.md), [glossary](GLOSSARY.md) and [decisions](docs/adr/)
- [Contributing](CONTRIBUTING.md)

The Python CLI this repository used to hold is
[release v0.1.1](https://github.com/dk2la/higgsflow/releases/tag/v0.1.1).
