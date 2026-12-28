# HiggsFlow

A calm desktop board for generating with Higgsfield: linked nodes for text, images, video, audio and 3D.

## Language

### Board

**Project**:
One piece of work: a Board with its Results and Assets.
_Avoid_: workspace (Higgsfield uses it for billing), folder

**Project file**:
One file that holds a whole Project with its media, to keep it or move it to another Mac. Exporting writes one, importing
adds the Project in it.
_Avoid_: archive, backup, package

**Board**:
The canvas of a Project, holding its Nodes and Links.
_Avoid_: canvas, graph, workflow

**Node**:
A box on the Board of one kind: Text, Image, Video, Audio or 3D. What it stands for, such as a character or a scene, is only its name.
_Avoid_: block, step, character node

**Port**:
A named input of a Node that accepts one kind of thing, such as "first frame". A Node's Ports follow its Model.
_Avoid_: socket, slot, handle

**Link**:
A connection that gives what one Node holds to a Port of another.
_Avoid_: edge, wire, connection

**Passed-down text**:
The text a Node receives from linked Text nodes and puts before its own.
_Avoid_: inherited prompt, parent prompt

**Outdated**:
Said of a Node whose inputs have changed since its newest Result was generated.
_Avoid_: stale, dirty

### Agents

**Action**:
One thing that can be done in the app, such as adding a Node, keeping a Result or filling a Model group. The interface and Agents use the same ones.
_Avoid_: command, tool, operation

**Agent**:
An AI program the user connects to HiggsFlow or talks to in its Chat, such as Claude Code or Codex.
_Avoid_: bot, assistant, AI

**Chat**:
The panel beside the Board in which the user talks to an Agent whose program HiggsFlow starts for them.
_Avoid_: terminal, prompt, console

**Conversation**:
What the user and an Agent say to each other in the Chat, from a first message on. A Project can have several.
_Avoid_: session (an Agent's program uses it for its own record), thread, chat history

**Activity**:
The list of Actions done in a Project and who did them: the user or a named Agent.
_Avoid_: log, history

**Approval**:
What an Agent needs from the user before it spends Credits or deletes a Project. It waits until the user approves or declines.
_Avoid_: permission, confirmation

**Budget**:
Credits that Agents may spend in one Project without asking for Approval. All Agents share it, and only the user sets it.
_Avoid_: limit, quota

### Results

**Run**:
One press of Generate on a Node, asking for one or more Results, or one time a Result is upscaled or loses its background.
_Avoid_: request, generation

**Job**:
Higgsfield's record of one generation it was asked for; a Run creates one Job per Result.
_Avoid_: request, task

**Unclear**:
Said of a Job of which nobody knows whether Higgsfield took it. Only the user can settle what became of it.
_Avoid_: lost, unknown, pending

**Practice**:
Said of Runs and Results made without Higgsfield: placeholders for which no Credits were spent. Only older versions made them, and the
example has some.
_Avoid_: demo, trial

**Result**:
One image, video, sound or 3D model on a Node, generated or added by the user. It is one file, or several that belong together.
_Avoid_: output, generation

**Asset**:
A Result the user chose to keep. Only Assets reach a Port: through a Link, or put straight into it.
_Avoid_: reference, pick, favourite

**Trash**:
Where rejected Results wait and can be restored from.
_Avoid_: archive, deleted

### Models

**Model**:
One generator offered by Higgsfield, such as Kling v3.0, with its own settings and rules.
_Avoid_: endpoint, job type

**Voice**:
Who speaks a text: one built into Higgsfield, or one the user cloned there. It is chosen on a Node by its name and belongs to
no Project.
_Avoid_: speaker, narrator, sound

**Model group**:
A named list of favourite Models made by the user and shared by all Projects.
_Avoid_: category, folder, preset

**Credits**:
The unit in which a Higgsfield subscription pays for a Run.
_Avoid_: tokens

**Price**:
The Credits one Run takes, as Higgsfield says before it is started. What it did take is only said in Credits.
_Avoid_: cost, estimate

### The app

**Error notes**:
The file in which the app writes down what went wrong, for the user to send to somebody.
_Avoid_: log, crash report
